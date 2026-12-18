import CryptoKit
import Foundation

/// A change this device commits: a file's new content, read from disk, or its deletion.
public enum FileChange: Sendable {
  case write(path: String, file: URL)
  case delete(path: String)

  var path: String {
    switch self {
    case .write(let path, _), .delete(let path): path
    }
  }
}

/// Writes this device's log, as PROTOCOL.md "Writing" says: chunks, then the batch, then the head.
/// The reader picks the batches up again on its next pull, the way it reads any device.
public actor LibraryWriter {
  public static let inlineBytes = 8 * 1024
  public static let chunkBytes = 4 * 1024 * 1024
  static let snapshotEvery = 256

  private let remote: RemoteStore
  private let keys: LibraryKeys
  private let state: StateStore
  let reader: LibraryReader
  public nonisolated let device: String
  private let deviceName: String
  private let now: @Sendable () -> Date

  /// The device id is made once and kept in `state`, so it lasts as long as this device's copy.
  public init(
    remote: RemoteStore, keys: LibraryKeys, state: StateStore, deviceName: String,
    now: @escaping @Sendable () -> Date = Date.init
  ) throws {
    self.remote = remote
    self.keys = keys
    self.state = state
    reader = LibraryReader(remote: remote, keys: keys, state: state)
    self.deviceName = deviceName
    self.now = now
    if let stored = try state.meta("writer:device") {
      device = stored
    } else {
      let made = Crypto.hex(Data(SymmetricKey(size: .bits128).withUnsafeBytes { Data($0) }))
      try state.setMeta("writer:device", made)
      device = made
    }
  }

  /// Commits `changes` as one batch, in order. A path that isn't safe is refused before anything is sent.
  @discardableResult
  public func commit(_ changes: [FileChange]) async throws -> Int {
    guard !changes.isEmpty else { return 0 }
    for change in changes where !isSafePath(change.path) {
      throw SyncError.malformed(change.path)
    }
    try await recover()
    var counter = Int(try state.meta("writer:counter") ?? "0") ?? 0
    var entries: [Entry] = []
    var catalog: JSONMerge.TagCatalog?
    var saves: [Int: [String]] = [:]
    for change in changes {
      counter += 1
      let version = Version(device: device, counter: counter)
      let basedOn = try state.heads(change.path).compactMap(Version.init(id:))
      let mtimeMs = (now().timeIntervalSince1970 * 1000).rounded()
      switch change {
      case .delete(let path):
        entries.append(
          Entry(
            path: path, version: version, basedOn: basedOn, deleted: true, size: 0,
            mtimeMs: mtimeMs, sha256: "", chunks: [], inline: nil))
      case .write(let path, let file):
        let (entry, metadata) = try await prepare(
          path: path, file: file, version: version, basedOn: basedOn, mtimeMs: mtimeMs)
        if path == "tags.json" {
          catalog = metadata.flatMap { JSONMerge.TagCatalog($0) }
        } else if let tags = JSONMerge.tagNames(metadata?["tags"]), !tags.isEmpty {
          saves[entries.count] = tags
        }
        entries.append(entry)
      }
    }
    try await recordTagIdentities(&entries, catalog: catalog, saves: saves)
    let seq = (Int(try state.meta("writer:seq") ?? "0") ?? 0) + 1
    var snapshotSeq = Int(try state.meta("writer:snapshotSeq") ?? "0") ?? 0
    let batch = Batch(
      device: device, deviceName: deviceName, seq: seq, prev: try state.meta("writer:chain") ?? "",
      createdAt: Self.iso(now()), entries: entries)
    let last = try await writeSealed(RemoteKeys.batch(device, seq), batch)
    try await writeSealed(
      RemoteKeys.head(device),
      Head(seq: seq, last: last, snapshotSeq: snapshotSeq, deviceName: deviceName))
    try state.transaction {
      for entry in entries { _ = try History.add(state, entry) }
      try state.setMeta("writer:seq", String(seq))
      try state.setMeta("writer:counter", String(counter))
      try state.setMeta("writer:chain", last)
      /// The reader has nothing new to learn from this batch, unless it's behind on this device's log.
      if try state.cursor(device) == seq - 1 {
        try state.setCursor(device, seq)
        try state.setMeta("chain:\(device)", last)
      }
    }
    if seq - snapshotSeq >= Self.snapshotEvery {
      try await writeSnapshot(seq, last: last)
      snapshotSeq = seq
      try await writeSealed(
        RemoteKeys.head(device), Head(seq: seq, last: last, snapshotSeq: seq, deviceName: deviceName))
    }
    return entries.count
  }

  /// Reads this device's own head before every commit. A head write can land in the bucket and
  /// still report failure, and the app can quit after writing one, so the head may be past what's
  /// recorded here. Those batches are this device's: take them, and never write their seqs again.
  private func recover() async throws {
    guard let head: Head = try await readSealed(RemoteKeys.head(device)) else { return }
    let local = Int(try state.meta("writer:seq") ?? "0") ?? 0
    guard head.seq >= local else { return }
    var counter = Int(try state.meta("writer:counter") ?? "0") ?? 0
    if head.seq > local {
      for seq in (local + 1)...head.seq {
        guard let batch: Batch = try await readSealed(RemoteKeys.batch(device, seq)) else { continue }
        for entry in batch.entries { counter = max(counter, entry.version.counter) }
      }
    }
    try state.transaction {
      try state.setMeta("writer:seq", String(head.seq))
      try state.setMeta("writer:counter", String(counter))
      try state.setMeta("writer:snapshotSeq", String(head.snapshotSeq))
      try state.setMeta("writer:chain", head.last)
    }
  }

  private func recordTagIdentities(
    _ entries: inout [Entry], catalog: JSONMerge.TagCatalog?, saves: [Int: [String]]
  ) async throws {
    let current: JSONMerge.TagCatalog
    if let index = entries.lastIndex(where: { $0.path == "tags.json" }) {
      guard !entries[index].deleted, let catalog else { return }
      current = catalog
      let parents = entries[index].basedOn.map(\.id)
      if !parents.isEmpty, let previous = try await reader.tagCatalog(parents) {
        entries[index].tagRenames = current.renames(since: previous)
      }
    } else {
      guard !saves.isEmpty, let seen = try await reader.tagCatalog() else { return }
      current = seen
    }
    for (index, tags) in saves {
      entries[index].tagRefs = current.references(for: tags)
    }
  }

  /// Small files travel inside the batch; larger ones go up in sealed chunks the bucket doesn't have yet.
  private func prepare(
    path: String, file: URL, version: Version, basedOn: [Version], mtimeMs: Double
  ) async throws -> (Entry, JSON?) {
    let handle = try FileHandle(forReadingFrom: file)
    defer { try? handle.close() }
    let size = Int(try handle.seekToEnd())
    try handle.seek(toOffset: 0)
    let metadata = path == "tags.json" || LibraryReader.isSaveInfo(path)
    if size <= Self.inlineBytes {
      let data = try handle.readToEnd() ?? Data()
      let entry = Entry(
        path: path, version: version, basedOn: basedOn, deleted: false, size: data.count,
        mtimeMs: mtimeMs, sha256: Crypto.sha256(data), chunks: [], inline: data.base64EncodedString())
      return (entry, metadata ? JSON.parse(data) : nil)
    }
    var bytes = metadata ? Data(capacity: size) : nil
    var hash = SHA256()
    var chunks: [String] = []
    while let part = try handle.read(upToCount: Self.chunkBytes), !part.isEmpty {
      hash.update(data: part)
      bytes?.append(part)
      let id = Crypto.chunkId(keys, part)
      let key = RemoteKeys.chunk(id)
      if try await !remote.exists(key) {
        try await remote.put(key, try Crypto.seal(keys.chunkSealKey, part, context: key))
      }
      chunks.append(id)
    }
    let entry = Entry(
      path: path, version: version, basedOn: basedOn, deleted: false, size: size,
      mtimeMs: mtimeMs, sha256: Crypto.hex(Data(hash.finalize())), chunks: chunks, inline: nil)
    return (entry, bytes.flatMap(JSON.parse))
  }

  /// This device's entries that are still current, so a new device can start from here.
  private func writeSnapshot(_ seq: Int, last: String) async throws {
    var entries: [Entry] = []
    for path in try state.headPaths() {
      for id in try state.heads(path) {
        if let entry = try state.entry(id), entry.version.device == device { entries.append(entry) }
      }
    }
    try await writeSealed(
      RemoteKeys.snapshot(device), Snapshot(device: device, seq: seq, last: last, entries: entries))
    try state.setMeta("writer:snapshotSeq", String(seq))
  }

  /// Returns the hex SHA-256 of the sealed box, which the next batch and the head name.
  @discardableResult
  private func writeSealed<T: Encodable>(_ key: String, _ value: T) async throws -> String {
    let plain = try JSONEncoder().encode(value)
    let box = try Crypto.seal(keys.logSealKey, plain, context: key)
    try await remote.put(key, box)
    return Crypto.sha256(box)
  }

  private func readSealed<T: Decodable>(_ key: String) async throws -> T? {
    guard let box = try await remote.get(key) else { return nil }
    let plain = try Crypto.open(keys.logSealKey, box, context: key)
    return try JSONDecoder().decode(T.self, from: plain)
  }

  /// Like JavaScript's `toISOString`, such as `2026-12-14T03:00:00.000Z`.
  static func iso(_ date: Date) -> String {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter.string(from: date)
  }
}

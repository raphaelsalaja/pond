import Foundation

/// What a path holds once every device's versions are settled.
public enum Resolved: Sendable, Equatable {
  case deleted
  /// One version's content.
  case entry(Entry)
  /// A JSON file two devices edited, merged. No single version holds it.
  case merged(JSON)
}

/// Opens a synced Library with the sync password or the recovery code.
public enum RemoteLibrary {
  public static func manifest(_ remote: RemoteStore) async throws -> LibraryManifest? {
    guard let body = try await remote.get(RemoteKeys.manifest) else { return nil }
    guard let manifest = try? JSONDecoder().decode(LibraryManifest.self, from: body) else {
      throw SyncError.malformed(RemoteKeys.manifest)
    }
    if manifest.format > formatVersion { throw SyncError.unsupportedFormat(manifest.format) }
    return manifest
  }

  /// scrypt takes a moment and a lot of memory, so this runs off the main actor.
  public static func open(
    _ remote: RemoteStore, secret: String, kind: WrappedKey.Kind = .password
  ) async throws -> (keys: LibraryKeys, manifest: LibraryManifest) {
    guard let manifest = try await manifest(remote) else { throw SyncError.noLibrary }
    guard let wrapped = manifest.keys.first(where: { $0.kind == kind }) else {
      throw SyncError.wrongSecret
    }
    let key = try await Task.detached(priority: .userInitiated) {
      try Crypto.unwrap(wrapped, secret: secret)
    }.value
    return (LibraryKeys(libraryKey: key), manifest)
  }
}

/// Reads every device's log from a bucket and settles each path, as PROTOCOL.md "Reading" and
/// "Current versions and conflicts" describe. It only reads: it never writes to the bucket.
public actor LibraryReader {
  public let remote: RemoteStore
  let keys: LibraryKeys
  let state: StateStore
  private let concurrency = 8
  private let window = 32

  public init(remote: RemoteStore, keys: LibraryKeys, state: StateStore) {
    self.remote = remote
    self.keys = keys
    self.state = state
  }

  /// Every path that has ever had an entry, deleted ones included.
  public func paths() throws -> [String] { try state.headPaths().sorted() }

  /// The name a device last gave in its `head`.
  public func deviceName(_ device: String) throws -> String {
    try state.meta("name:\(device)") ?? String(device.prefix(6))
  }

  /// Reads what's new from every device and returns the paths whose heads moved.
  @discardableResult
  public func pull() async throws -> Set<String> {
    let found = try await remote.listFolders(RemoteKeys.devices)
    let known = try decodeDevices(try state.meta("devices"))
    let devices = Array(Set(known).union(found)).sorted()
    try state.setMeta("devices", String(decoding: try JSONEncoder().encode(devices), as: UTF8.self))
    var changed = Set<String>()
    for device in devices {
      guard let head: Head = try await readSealed(RemoteKeys.head(device)),
        head.seq > (try state.cursor(device))
      else { continue }
      changed.formUnion(try await readDevice(device, head: head))
    }
    try await backfill(changed)
    try state.setMeta("pulledAt", ISO8601DateFormatter().string(from: Date()))
    return changed
  }

  /// What a path should hold now.
  public func resolve(_ path: String) async throws -> Resolved {
    let entries = try state.heads(path).compactMap { try state.entry($0) }
    /// An edit beats a delete, so a file only goes when every side deleted it.
    let live = entries.filter { !$0.deleted }.sorted(by: Self.newerFirst)
    guard let winner = live.first else { return .deleted }
    if Set(live.map(\.sha256)).count == 1 { return .entry(winner) }
    if path.hasSuffix(".json"), let merged = try await mergeLive(live) {
      for entry in live where try await json(entry) == merged { return .entry(entry) }
      return .merged(merged)
    }
    return .entry(winner)
  }

  /// The bytes of a resolved path, or nil when it's deleted.
  public func content(_ path: String) async throws -> Data? {
    switch try await resolve(path) {
    case .deleted: return nil
    case .entry(let entry): return try await content(of: entry)
    case .merged(let value): return try JSONEncoder().encode(value)
    }
  }

  /// The bytes of one version, from its inline copy or its chunks. Each chunk's id is checked after it's opened.
  public func content(of entry: Entry) async throws -> Data {
    if let inline = entry.inline {
      guard let data = Data(base64Encoded: inline) else { throw SyncError.malformed(entry.path) }
      return data
    }
    var out = Data(capacity: entry.size)
    for id in entry.chunks {
      let key = RemoteKeys.chunk(id)
      guard let box = try await remote.get(key) else { throw SyncError.missingObject(key) }
      let part = try Crypto.open(keys.chunkSealKey, box, context: key)
      guard Crypto.chunkId(keys, part) == id else { throw SyncError.missingObject(key) }
      out.append(part)
    }
    return out
  }

  // MARK: Reading logs

  private func readSealed<T: Decodable>(_ key: String) async throws -> T? {
    guard let box = try await remote.get(key) else { return nil }
    let plain = try Crypto.open(keys.logSealKey, box, context: key)
    guard let value = try? JSONDecoder().decode(T.self, from: plain) else {
      throw SyncError.malformed(key)
    }
    return value
  }

  private func take(_ entry: Entry, from device: String, into changed: inout Set<String>) throws {
    guard isSafePath(entry.path), entry.version.device == device else { return }
    if try History.add(state, entry) { changed.insert(entry.path) }
  }

  /// Reads `log/<from>` through `log/<to>` of one device, a window at a time, applying each batch in order.
  private func readLog(_ device: String, from: Int, to: Int, apply: (Batch) throws -> Void) async throws {
    var start = from
    while start <= to {
      let seqs = Array(start...min(to, start + window - 1))
      let batches = try await withThrowingTaskGroup(of: (Int, Batch).self) { group in
        var out: [Int: Batch] = [:]
        var pending = seqs[...]
        func launch() {
          guard let seq = pending.popFirst() else { return }
          group.addTask {
            let key = RemoteKeys.batch(device, seq)
            guard let batch: Batch = try await self.readSealed(key) else {
              throw SyncError.missingObject(key)
            }
            return (seq, batch)
          }
        }
        for _ in 0..<concurrency { launch() }
        while let (seq, batch) = try await group.next() {
          out[seq] = batch
          launch()
        }
        return seqs.compactMap { out[$0] }
      }
      try state.transaction {
        for batch in batches { try apply(batch) }
      }
      start += window
    }
  }

  private func readDevice(_ device: String, head: Head) async throws -> Set<String> {
    var changed = Set<String>()
    var cursor = try state.cursor(device)
    try state.setMeta("name:\(device)", head.deviceName)
    if cursor == 0, head.snapshotSeq > 0,
      let snapshot: Snapshot = try await readSealed(RemoteKeys.snapshot(device)),
      snapshot.seq == head.snapshotSeq
    {
      try state.transaction {
        for entry in snapshot.entries { try take(entry, from: device, into: &changed) }
        try state.setCursor(device, snapshot.seq)
        try state.setMeta("skipped:\(device)", String(snapshot.seq))
      }
      cursor = snapshot.seq
    }
    var found = Set<String>()
    try await readLog(device, from: cursor + 1, to: head.seq) { batch in
      for entry in batch.entries { try take(entry, from: device, into: &found) }
      try state.setCursor(device, batch.seq)
    }
    return changed.union(found)
  }

  /// A snapshot holds only a device's current entries. When a conflict names a version this
  /// device skipped by starting from one, read the log the snapshot let it skip.
  private func backfill(_ paths: Set<String>) async throws {
    let conflicted = try paths.filter { try state.heads($0).count > 1 }
    while true {
      let heads = try conflicted.flatMap { try state.heads($0) }
      let devices = try Set(
        History.missingAncestors(state, heads).compactMap { Version(id: $0)?.device }
          .filter { Int(try state.meta("skipped:\($0)") ?? "0") ?? 0 > 0 })
      if devices.isEmpty { return }
      for device in devices.sorted() {
        let skipped = Int(try state.meta("skipped:\(device)") ?? "0") ?? 0
        var ignored = Set<String>()
        try await readLog(device, from: 1, to: skipped) { batch in
          for entry in batch.entries { try take(entry, from: device, into: &ignored) }
        }
        try state.setMeta("skipped:\(device)", "0")
      }
    }
  }

  private func decodeDevices(_ text: String?) throws -> [String] {
    guard let text else { return [] }
    return (try? JSONDecoder().decode([String].self, from: Data(text.utf8))) ?? []
  }

  // MARK: Settling

  /// Newest first: later mtime, then the higher device id, then the higher counter.
  static func newerFirst(_ a: Entry, _ b: Entry) -> Bool {
    if a.mtimeMs != b.mtimeMs { return a.mtimeMs > b.mtimeMs }
    if a.version.device != b.version.device { return a.version.device > b.version.device }
    return a.version.counter > b.version.counter
  }

  private func json(_ entry: Entry) async throws -> JSON? {
    if entry.deleted { return nil }
    return JSON.parse(try await content(of: entry))
  }

  /// Merges every live version, oldest first, so the newest edit wins where two touched the same value.
  private func mergeLive(_ live: [Entry]) async throws -> JSON? {
    let oldestFirst = live.sorted { Self.newerFirst($1, $0) }
    guard let first = oldestFirst.first, var merged = try await json(first) else { return nil }
    var folded = [first.version.id]
    for entry in oldestFirst.dropFirst() {
      guard let theirs = try await json(entry) else { return nil }
      let id = entry.version.id
      var base: JSON?
      for done in folded {
        if let found = try History.commonAncestor(state, done, id) {
          if let baseEntry = try state.entry(found) { base = try await json(baseEntry) }
          break
        }
      }
      merged = JSONMerge.merge(base: base, ours: merged, theirs: theirs, oursWins: false)
      folded.append(id)
    }
    return merged
  }
}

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
  private var cachedCatalog: (heads: [String], catalog: JSONMerge.TagCatalog?)?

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

  /// Reads what's new from every device and returns the paths whose heads moved, with any an
  /// earlier refresh didn't get to index.
  @discardableResult
  public func pull() async throws -> Set<String> {
    var changed = try state.unindexed()
    /// The catalog the index was made with. It moves only once the Saves a rename touches are recorded.
    if try state.meta("indexedTags") == nil { try setList("indexedTags", try state.heads("tags.json")) }
    let previous = try decodeList(try state.meta("indexedTags"))
    let found = try await remote.listFolders(RemoteKeys.devices)
    let known = try decodeList(try state.meta("devices"))
    let devices = Array(Set(known).union(found)).sorted()
    try setList("devices", devices)
    for device in devices {
      guard let head: Head = try await readSealed(RemoteKeys.head(device)),
        head.seq > (try state.cursor(device))
      else { continue }
      changed.formUnion(try await readDevice(device, head: head))
    }
    let catalog = try state.heads("tags.json")
    if catalog != previous {
      changed.formUnion(try state.conflictedPaths().filter(Self.isSaveInfo))
    }
    do {
      try await backfill(changed)
      if catalog != previous {
        let before = try await tagCatalog(previous)?.names ?? [:]
        let after = try await tagCatalog()?.names ?? [:]
        let ids = Set(before.keys).union(after.keys).filter { id in
          guard let old = before[id], let new = after[id] else { return true }
          return !old.utf8.elementsEqual(new.utf8)
        }
        if !ids.isEmpty { changed.formUnion(try state.pathsWithTagIDs(ids).filter(Self.isSaveInfo)) }
      }
      try state.transaction {
        try state.addUnindexed(changed)
        if catalog != previous { try setList("indexedTags", catalog) }
      }
    } catch let error where !SyncError.stopsReading(error) {
      /// An old log or a catalog that can't be read holds back only the conflicts that need it.
      /// They stay unindexed, so the next pull tries again.
      try state.addUnindexed(changed)
      changed = try changed.filter { try state.heads($0).count < 2 }
    }
    try state.setMeta("pulledAt", ISO8601DateFormatter().string(from: Date()))
    return changed
  }

  /// What a path should hold now.
  public func resolve(_ path: String) async throws -> Resolved {
    let entries = try state.heads(path).compactMap { try state.entry($0) }
    /// An edit beats a delete, so a file only goes when every side deleted it.
    let live = entries.filter { !$0.deleted }.sorted(by: Self.newerFirst)
    guard let winner = live.first else { return .deleted }
    let save = Self.isSaveInfo(path)
    if Set(live.map(\.sha256)).count == 1 && !(save && live.contains { $0.tagRefs != nil }) {
      return .entry(winner)
    }
    var bases: [[String]: JSON] = [:]
    if path.hasSuffix(".json"), let merged = try await mergeLive(live, save: save, bases: &bases) {
      let tags = save ? JSONMerge.tagNames(merged["tags"]) : nil
      for entry in live {
        guard let value = try await json(entry), value == merged else { continue }
        if let tags, let names = JSONMerge.tagNames(value["tags"]), !JSONMerge.sameSpellings(tags, names) {
          continue
        }
        return .entry(entry)
      }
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
    try await readBox(key)?.value
  }

  /// A sealed object with the hex SHA-256 of its box, which the next batch and the head name.
  private func readBox<T: Decodable>(_ key: String) async throws -> (value: T, hash: String)? {
    guard let box = try await remote.get(key) else { return nil }
    let plain = try Crypto.open(keys.logSealKey, box, context: key)
    guard let value = try? JSONDecoder().decode(T.self, from: plain) else {
      throw SyncError.malformed(key)
    }
    return (value, Crypto.sha256(box))
  }

  private func take(_ entry: Entry, from device: String, into changed: inout Set<String>) throws {
    guard isSafePath(entry.path), entry.version.device == device else { return }
    if try History.add(state, entry) { changed.insert(entry.path) }
  }

  /// Reads `log/<from>` through `log/<to>` of one device, a window at a time, applying each batch
  /// in order. Each batch must name the hash of the one before it, starting from `chain`, and the
  /// last must hash to `end`, so an old or swapped batch is refused before anything is applied.
  private func readLog(
    _ device: String, from: Int, to: Int, chain: String, end: String,
    apply: (Batch, String) throws -> Void
  ) async throws {
    var start = from
    var previous = chain
    while start <= to {
      let seqs = Array(start...min(to, start + window - 1))
      let batches = try await withThrowingTaskGroup(of: (Int, Batch, String).self) { group in
        var out: [Int: (Batch, String)] = [:]
        var pending = seqs[...]
        func launch() {
          guard let seq = pending.popFirst() else { return }
          group.addTask {
            let key = RemoteKeys.batch(device, seq)
            guard let (batch, hash): (Batch, String) = try await self.readBox(key) else {
              throw SyncError.missingObject(key)
            }
            return (seq, batch, hash)
          }
        }
        for _ in 0..<concurrency { launch() }
        while let (seq, batch, hash) = try await group.next() {
          out[seq] = (batch, hash)
          launch()
        }
        return seqs.compactMap { seq in out[seq].map { (seq, $0.0, $0.1) } }
      }
      for (seq, batch, hash) in batches {
        guard batch.prev == previous, batch.seq == seq else {
          throw SyncError.brokenLog(RemoteKeys.batch(device, seq))
        }
        previous = hash
      }
      if start + window > to, previous != end {
        throw SyncError.brokenLog(RemoteKeys.batch(device, to))
      }
      try state.transaction {
        for (_, batch, hash) in batches { try apply(batch, hash) }
      }
      start += window
    }
  }

  private func readDevice(_ device: String, head: Head) async throws -> Set<String> {
    var changed = Set<String>()
    var cursor = try state.cursor(device)
    var chain = try state.meta("chain:\(device)") ?? ""
    try state.setMeta("name:\(device)", head.deviceName)
    if cursor == 0, head.snapshotSeq > 0,
      let snapshot: Snapshot = try await readSealed(RemoteKeys.snapshot(device)),
      snapshot.seq == head.snapshotSeq
    {
      if snapshot.seq == head.seq, snapshot.last != head.last {
        throw SyncError.brokenLog(RemoteKeys.snapshot(device))
      }
      try state.transaction {
        for entry in snapshot.entries { try take(entry, from: device, into: &changed) }
        try state.addUnindexed(changed)
        try state.setCursor(device, snapshot.seq)
        try state.setMeta("chain:\(device)", snapshot.last)
        try state.setMeta("skipped:\(device)", String(snapshot.seq))
        try state.setMeta("skippedChain:\(device)", snapshot.last)
      }
      cursor = snapshot.seq
      chain = snapshot.last
    }
    var found = Set<String>()
    try await readLog(device, from: cursor + 1, to: head.seq, chain: chain, end: head.last) {
      batch, hash in
      var moved = Set<String>()
      for entry in batch.entries { try take(entry, from: device, into: &moved) }
      try state.addUnindexed(moved)
      found.formUnion(moved)
      try state.setCursor(device, batch.seq)
      try state.setMeta("chain:\(device)", hash)
    }
    return changed.union(found)
  }

  /// A snapshot holds only a device's current entries. When a conflict names a version this
  /// device skipped by starting from one, read the log the snapshot let it skip.
  private func backfill(_ paths: Set<String>) async throws {
    var conflicted = try paths.filter { try state.heads($0).count > 1 }
    if conflicted.contains(where: Self.isSaveInfo) { conflicted.insert("tags.json") }
    while true {
      let heads = try conflicted.flatMap { try state.heads($0) }
      let devices = try Set(
        History.missingAncestors(state, heads).compactMap { Version(id: $0)?.device }
          .filter { Int(try state.meta("skipped:\($0)") ?? "0") ?? 0 > 0 })
      if devices.isEmpty { return }
      for device in devices.sorted() {
        let skipped = Int(try state.meta("skipped:\(device)") ?? "0") ?? 0
        var ignored = Set<String>()
        let end = try state.meta("skippedChain:\(device)") ?? ""
        try await readLog(device, from: 1, to: skipped, chain: "", end: end) { batch, _ in
          for entry in batch.entries { try take(entry, from: device, into: &ignored) }
        }
        cachedCatalog = nil
        try state.setMeta("skipped:\(device)", "0")
      }
    }
  }

  private func setList(_ key: String, _ list: [String]) throws {
    try state.setMeta(key, String(decoding: try JSONEncoder().encode(list), as: UTF8.self))
  }

  private func decodeList(_ text: String?) throws -> [String] {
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

  static func isSaveInfo(_ path: String) -> Bool {
    path.wholeMatch(of: /(?:items|trash)\/[^\/]+\.info\/info\.json/) != nil
  }

  func tagCatalog(_ versions: [String]? = nil) async throws -> JSONMerge.TagCatalog? {
    let heads = try versions ?? state.heads("tags.json")
    if let cachedCatalog, cachedCatalog.heads == heads { return cachedCatalog.catalog }
    let entries = try heads.compactMap { try state.entry($0) }
    guard entries.count == heads.count else { return nil }
    let live = entries.filter { !$0.deleted }
    var bases: [[String]: JSON] = [:]
    var catalog: JSONMerge.TagCatalog?
    if !live.isEmpty, let merged = try await mergeLive(live, save: false, bases: &bases) {
      catalog = JSONMerge.TagCatalog(merged, try History.tagRenames(state, heads))
    }
    cachedCatalog = (heads, catalog)
    return catalog
  }

  /// Merges every live version, oldest first, so the newest edit wins where two touched the same value.
  private func mergeLive(_ live: [Entry], save: Bool, bases: inout [[String]: JSON]) async throws -> JSON? {
    let oldestFirst = live.sorted { Self.newerFirst($1, $0) }
    let key = oldestFirst.map(\.version.id)
    if let cached = bases[key] { return cached }
    let catalog = save ? try await tagCatalog() : nil
    func projected(_ entry: Entry) async throws -> JSON? {
      guard let value = try await json(entry) else { return nil }
      return catalog?.project(value, entry.tagRefs) ?? value
    }
    guard let first = oldestFirst.first, var merged = try await projected(first) else { return nil }
    var folded = [first.version.id]
    for entry in oldestFirst.dropFirst() {
      guard let theirs = try await projected(entry) else { return nil }
      let id = entry.version.id
      var base: JSON?
      var baseID: String?
      for done in folded {
        if let found = try History.commonAncestor(state, done, id) {
          baseID = found
          if let baseEntry = try state.entry(found) { base = try await projected(baseEntry) }
          break
        }
      }
      let left = save ? JSONMerge.tagNames(merged["tags"]) : nil
      let right = save ? JSONMerge.tagNames(theirs["tags"]) : nil
      let ours = merged
      merged = JSONMerge.merge(base: base, ours: ours, theirs: theirs, oursWins: false)
      if first.path == "tags.json", baseID != nil {
        let shared = try History.sharedHeads(state, folded, id)
        let changes = try History.tagRenames(state, folded + [id], since: shared)
        merged = JSONMerge.resolveCatalogNames(merged, ours, theirs, changes)
      }
      if let left, let right, !JSONMerge.sameSpellings(left, right) {
        let shared = try History.sharedHeads(state, folded, id)
        let prior = shared.count == 1 && shared.first?.version.id == baseID
          ? base : try await mergeLive(shared, save: save, bases: &bases)
        let refs = shared.count == 1 ? shared.first?.tagRefs : nil
        if let tags = JSONMerge.mergeSaveTags(prior?["tags"], left, right, catalog, refs) {
          merged["tags"] = .array(tags.map(JSON.string))
        }
      }
      folded.append(id)
    }
    bases[key] = merged
    return merged
  }
}

import Foundation

/// Everything one device remembers about one synced Library: every entry it has read,
/// each path's current heads, and how far it has read each device's log.
public protocol StateStore: AnyObject, Sendable {
  func meta(_ key: String) throws -> String?
  func setMeta(_ key: String, _ value: String) throws
  func entry(_ id: String) throws -> Entry?
  func putEntry(_ entry: Entry) throws
  /// The newest versions of a path that no other version replaced. More than one means a conflict.
  func heads(_ path: String) throws -> [String]
  func setHeads(_ path: String, _ heads: [String]) throws
  func headPaths() throws -> [String]
  func conflictedPaths() throws -> [String]
  func pathsWithTagIDs(_ ids: Set<String>) throws -> [String]
  func cursor(_ device: String) throws -> Int
  func setCursor(_ device: String, _ seq: Int) throws
  /// Paths that were read as changed and aren't indexed yet, so a refresh that stops early leaves them for the next one.
  func unindexed() throws -> Set<String>
  /// Call it in the transaction that moves the cursor past `paths`. It keeps nothing until a first
  /// full pass is done, because until then every path is indexed anyway. A path already there is left as it is.
  func addUnindexed(_ paths: Set<String>) throws
  /// Marks a path that couldn't be read. It stays unindexed.
  func markUnreadable(_ path: String) throws
  /// The unindexed paths that couldn't be read, the one tried longest ago first.
  func unreadable() throws -> [String]
  func clearUnindexed(_ paths: Set<String>) throws
  func transaction<T>(_ run: () throws -> T) throws -> T
}

public extension StateStore {
  func conflictedPaths() throws -> [String] {
    try headPaths().filter { try heads($0).count > 1 }
  }

  func pathsWithTagIDs(_ ids: Set<String>) throws -> [String] {
    try headPaths().filter { path in
      let versions = try heads(path)
      guard versions.count == 1, let head = versions.first, let tags = try entry(head)?.tagRefs else { return false }
      return !ids.isDisjoint(with: tags.compactMap { $0?.id })
    }
  }
}

/// A `StateStore` in memory, for tests and previews.
public final class MemoryState: StateStore, @unchecked Sendable {
  private var metaValues: [String: String] = [:]
  private var entries: [String: Entry] = [:]
  private var headsByPath: [String: [String]] = [:]
  private var cursors: [String: Int] = [:]
  private var unindexedPaths = Set<String>()
  private var unreadablePaths: [String] = []

  public init() {}

  public func meta(_ key: String) -> String? { metaValues[key] }
  public func setMeta(_ key: String, _ value: String) { metaValues[key] = value }
  public func entry(_ id: String) -> Entry? { entries[id] }
  public func putEntry(_ entry: Entry) { entries[entry.version.id] = entry }
  public func heads(_ path: String) -> [String] { headsByPath[path] ?? [] }
  public func setHeads(_ path: String, _ heads: [String]) { headsByPath[path] = heads }
  public func headPaths() -> [String] { Array(headsByPath.keys) }
  public func cursor(_ device: String) -> Int { cursors[device] ?? 0 }
  public func setCursor(_ device: String, _ seq: Int) { cursors[device] = seq }
  public func unindexed() -> Set<String> { unindexedPaths }
  public func addUnindexed(_ paths: Set<String>) {
    if metaValues["indexed"] == "1" { unindexedPaths.formUnion(paths) }
  }
  public func markUnreadable(_ path: String) {
    unindexedPaths.insert(path)
    unreadablePaths.removeAll { $0 == path }
    unreadablePaths.append(path)
  }
  public func unreadable() -> [String] { unreadablePaths }
  public func clearUnindexed(_ paths: Set<String>) {
    unindexedPaths.subtract(paths)
    unreadablePaths.removeAll { paths.contains($0) }
  }
  public func transaction<T>(_ run: () throws -> T) throws -> T { try run() }
}

/// The version-graph rules from `packages/sync/src/state.ts`.
enum History {
  /// Every version `descendant` was built on, nearest first, including itself.
  static func ancestry(_ state: StateStore, _ descendant: String) throws -> [String] {
    var seen = Set<String>()
    var queue = [descendant]
    var out: [String] = []
    var index = 0
    while index < queue.count {
      let id = queue[index]
      index += 1
      guard seen.insert(id).inserted else { continue }
      out.append(id)
      if let entry = try state.entry(id) { queue.append(contentsOf: entry.basedOn.map(\.id)) }
    }
    return out
  }

  static func isAncestor(_ state: StateStore, _ ancestor: String, of descendant: String) throws -> Bool {
    if ancestor == descendant { return false }
    return try ancestry(state, descendant).contains(ancestor)
  }

  /// The nearest version both were built on, or nil when they share none this device knows.
  static func commonAncestor(_ state: StateStore, _ a: String, _ b: String) throws -> String? {
    let fromA = Set(try ancestry(state, a))
    return try ancestry(state, b).first { fromA.contains($0) }
  }

  static func sharedHeads(_ state: StateStore, _ folded: [String], _ next: String) throws -> [Entry] {
    let previous = Set(try folded.flatMap { try ancestry(state, $0) })
    var shared: [Entry] = []
    var replaced = Set<String>()
    for id in try ancestry(state, next) where previous.contains(id) {
      guard let entry = try state.entry(id) else { continue }
      shared.append(entry)
      replaced.formUnion(entry.basedOn.map(\.id))
    }
    return shared.filter { !$0.deleted && !replaced.contains($0.version.id) }
  }

  static func tagRenames(
    _ state: StateStore, _ heads: [String], since shared: [Entry] = []
  ) throws -> [TagRename] {
    var seen = Set(shared.map(\.version.id))
    var pending = heads
    var changes: [Entry] = []
    while let id = pending.popLast() {
      guard seen.insert(id).inserted, let entry = try state.entry(id), entry.path == "tags.json", !entry.deleted else { continue }
      if entry.tagRenames != nil { changes.append(entry) }
      pending.append(contentsOf: entry.basedOn.map(\.id))
    }
    return changes.sorted(by: LibraryReader.newerFirst).flatMap { $0.tagRenames ?? [] }
  }

  /// Versions the ancestry of `ids` names but this device has no entry for.
  static func missingAncestors(_ state: StateStore, _ ids: [String]) throws -> [String] {
    var missing = Set<String>()
    for id in ids {
      for found in try ancestry(state, id) where try state.entry(found) == nil { missing.insert(found) }
    }
    return missing.sorted()
  }

  /// Records an entry and moves its path's heads forward. Returns whether the heads changed.
  @discardableResult
  static func add(_ state: StateStore, _ entry: Entry) throws -> Bool {
    let id = entry.version.id
    if try state.entry(id) != nil { return false }
    try state.putEntry(entry)
    let current = try state.heads(entry.path)
    let replaced = Set(entry.basedOn.map(\.id))
    /// A late entry can link a head to one it was built on, so every candidate is checked against the others.
    let candidates = current.allSatisfy { replaced.contains($0) } ? [id] : current + [id]
    let next = try candidates.filter { head in
      try !candidates.contains { other in try isAncestor(state, head, of: other) }
    }.sorted()
    if next == current { return false }
    try state.setHeads(entry.path, next)
    return true
  }
}

import Foundation

/// A parsed JSON value. Object key order isn't kept, so the phone writes records with sorted keys.
public enum JSON: Hashable, Sendable, Codable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([JSON])
  case object([String: JSON])

  public init(from decoder: Decoder) throws {
    let container = try decoder.singleValueContainer()
    if container.decodeNil() {
      self = .null
    } else if let value = try? container.decode(Bool.self) {
      self = .bool(value)
    } else if let value = try? container.decode(Double.self) {
      self = .number(value)
    } else if let value = try? container.decode(String.self) {
      self = .string(value)
    } else if let value = try? container.decode([JSON].self) {
      self = .array(value)
    } else {
      self = .object(try container.decode([String: JSON].self))
    }
  }

  public func encode(to encoder: Encoder) throws {
    var container = encoder.singleValueContainer()
    switch self {
    case .null: try container.encodeNil()
    case .bool(let value): try container.encode(value)
    case .number(let value): try container.encode(value)
    case .string(let value): try container.encode(value)
    case .array(let value): try container.encode(value)
    case .object(let value): try container.encode(value)
    }
  }

  /// Nil when the bytes aren't JSON.
  public static func parse(_ data: Data) -> JSON? {
    try? JSONDecoder().decode(JSON.self, from: data)
  }

  public subscript(key: String) -> JSON? {
    get {
      if case .object(let fields) = self { return fields[key] }
      return nil
    }
    /// Setting a key on anything but an object makes it an object.
    set {
      var fields: [String: JSON] = [:]
      if case .object(let existing) = self { fields = existing }
      fields[key] = newValue
      self = .object(fields)
    }
  }

  /// Sorted keys and two-space indents, as Pond on a computer writes Library files.
  public func encoded() throws -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes, .prettyPrinted]
    var data = try encoder.encode(self)
    data.append(0x0A)
    return data
  }

  public var string: String? {
    if case .string(let value) = self { return value }
    return nil
  }

  public var number: Double? {
    if case .number(let value) = self { return value }
    return nil
  }

  public var bool: Bool? {
    if case .bool(let value) = self { return value }
    return nil
  }

  public var array: [JSON]? {
    if case .array(let value) = self { return value }
    return nil
  }
}

/// A port of `packages/sync/src/merge.ts`. A nil slot is a key or record one side doesn't have.
enum JSONMerge {
  /// Three-way merge of two edits of one JSON document. Where both sides changed the same value, `oursWins` picks the side.
  static func merge(base: JSON?, ours: JSON, theirs: JSON, oursWins: Bool) -> JSON {
    slot(base, ours, theirs, oursWins) ?? ours
  }

  private static func tagKey(_ name: String) -> String {
    tagSpelling(name).lowercased()
  }

  /// A tag's exact spelling, for telling apart case variants such as Motion and motion.
  private static func tagSpelling(_ name: String) -> String {
    name.precomposedStringWithCanonicalMapping
      .trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}")))
  }

  /// Compare by spelling only where one list holds two variants of a name.
  private static func tagKeys(_ lists: [[String]]) -> (String) -> String {
    var variants = Set<String>()
    for list in lists {
      var spellings: [String: String] = [:]
      for name in list {
        let key = tagKey(name)
        if let seen = spellings[key] {
          if !seen.utf8.elementsEqual(tagSpelling(name).utf8) { variants.insert(key) }
        } else {
          spellings[key] = tagSpelling(name)
        }
      }
    }
    return { name in
      let key = tagKey(name)
      return variants.contains(key) ? tagSpelling(name) : key
    }
  }

  static func tagNames(_ value: JSON?) -> [String]? {
    guard let list = value?.array else { return nil }
    let names = list.compactMap(\.string)
    return names.count == list.count ? names : nil
  }

  static func sameSpellings(_ left: [String], _ right: [String]) -> Bool {
    left.elementsEqual(right) { $0.utf8.elementsEqual($1.utf8) }
  }

  static func resolveCatalogNames(
    _ merged: JSON, _ ours: JSON, _ theirs: JSON, _ newestFirst: [TagRename]
  ) -> JSON {
    guard newestFirst.count >= 2, let rows = merged["tags"]?.array,
      let left = TagCatalog(ours)?.names, let right = TagCatalog(theirs)?.names else { return merged }
    let groups = Dictionary(grouping: newestFirst, by: \.id)
    var result = merged
    result["tags"] = .array(rows.map { row in
      guard let id = row["id"]?.string, let group = groups[id], let a = left[id], let b = right[id],
        let current = row["name"]?.string, group.contains(where: { $0.to.utf8.elementsEqual(current.utf8) }),
        let winner = group.first(where: { $0.to.utf8.elementsEqual(a.utf8) || $0.to.utf8.elementsEqual(b.utf8) })
      else { return row }
      var updated = row
      updated["name"] = .string(winner.to)
      return updated
    })
    guard let resolved = TagCatalog(result) else { return merged }
    /// Never turn two names into case variants of each other.
    if let before = TagCatalog(merged), resolved.variantCount > before.variantCount { return merged }
    return result
  }

  /// Owns a name that several tags share in different cases, such as Motion and motion. No tag ID is empty.
  private static let variantsOwner = ""

  struct TagCatalog: Sendable {
    private(set) var names: [String: String] = [:]
    private var orderedIDs: [String] = []
    private var owners: [String: String] = [:]
    private var spellings: [String: String] = [:]
    private var lastNames: [String: String] = [:]
    private var sources: [String: Set<String>] = [:]
    private var aliases: [String: Set<String>] = [:]

    init?(_ catalog: JSON, _ changes: [TagRename] = []) {
      guard let tags = catalog["tags"]?.array else { return nil }
      for tag in tags {
        guard let id = tag["id"]?.string, !id.isEmpty, names[id] == nil,
          let name = tag["name"]?.string else { return nil }
        let key = tagKey(name)
        let spelling = tagSpelling(name)
        guard !key.isEmpty, spellings[spelling] == nil else { return nil }
        names[id] = name
        spellings[spelling] = id
        owners[key] = owners[key] == nil ? id : variantsOwner
        orderedIDs.append(id)
      }
      for change in changes {
        if lastNames[change.id] == nil { lastNames[change.id] = change.to }
        let key = tagKey(change.from)
        sources[key, default: []].insert(change.id)
        aliases[change.id, default: []].formUnion([key, tagKey(change.to)])
      }
    }

    var variantCount: Int { owners.values.filter { $0 == variantsOwner }.count }

    /// A variant such as Motion or motion is known only by its exact spelling.
    func id(of tag: String) -> String? {
      let id = owners[tagKey(tag)]
      return id == variantsOwner ? spellings[tagSpelling(tag)] : id
    }

    func references(for tags: [String]) -> [TagRef?]? {
      let refs = tags.map { tag -> TagRef? in
        guard let id = id(of: tag), let name = names[id] else { return nil }
        return TagRef(id: id, name: name)
      }
      return refs.contains(where: { $0 != nil }) ? refs : nil
    }

    func renames(since previous: Self) -> [TagRename]? {
      let changes = orderedIDs.compactMap { id -> TagRename? in
        guard let from = previous.names[id], let to = names[id], !from.utf8.elementsEqual(to.utf8) else { return nil }
        let oldKey = tagKey(from)
        let newKey = tagKey(to)
        guard oldKey == newKey || (previous.owners[newKey] == nil && owners[oldKey] == nil) else { return nil }
        return TagRename(id: id, from: from, to: to)
      }
      return changes.isEmpty ? nil : changes
    }

    func project(_ value: JSON, _ refs: [TagRef?]?) -> JSON {
      guard let refs, let tags = tagNames(value["tags"]), tags.count == refs.count else { return value }
      let projected = zip(tags, refs).map { tag, ref in
        guard let ref, let name = names[ref.id], !name.utf8.elementsEqual(ref.name.utf8) else { return tag }
        return name
      }
      /// A Save can already hold variants such as Motion and motion. Only refuse to merge two names.
      guard !sameSpellings(projected, tags),
        Set(projected.map(tagKey)).count >= Set(tags.map(tagKey)).count,
        Set(projected.map(tagSpelling)).count >= Set(tags.map(tagSpelling)).count else { return value }
      var result = value
      result["tags"] = .array(projected.map(JSON.string))
      return result
    }

    func resolve(_ base: [String], _ left: [String], _ right: [String], _ baseRefs: [TagRef?]?) -> [String: String] {
      var result: [String: String] = [:]
      let lists = [base, left, right].map { $0.map(tagKey) }
      for (index, key) in lists[0].enumerated() {
        let recorded = baseRefs?.count == base.count ? baseRefs?[index]?.id : nil
        let ids = sources[key] ?? []
        guard let id = recorded ?? (ids.count == 1 ? ids.first : nil),
          recorded != nil || owners[key] == nil || owners[key] == id,
          let name = names[id] ?? lastNames[id], owners[tagKey(name)] == nil || owners[tagKey(name)] == id,
          let keys = aliases[id], keys.contains(key), keys.contains(tagKey(name)),
          lists.allSatisfy({ $0.filter(keys.contains).count <= 1 }),
          lists.dropFirst().joined().contains(where: { $0 != key && keys.contains($0) })
        else { continue }
        for alias in keys where recorded == nil || owners[alias] == nil || owners[alias] == id {
          result[alias] = name
        }
      }
      return result
    }
  }

  static func mergeSaveTags(
    _ prior: JSON?, _ ours: [String], _ theirs: [String], _ catalog: TagCatalog?, _ baseRefs: [TagRef?]?
  ) -> [String]? {
    guard let base = tagNames(prior ?? .array([])) else { return nil }
    let aliases = catalog?.resolve(base, ours, theirs, baseRefs) ?? [:]
    func resolve(_ names: [String]) -> [String] {
      aliases.isEmpty ? names : names.map { aliases[tagKey($0)] ?? $0 }
    }
    let original = resolve(base)
    let left = resolve(ours)
    let right = resolve(theirs)
    if prior != nil && sameSpellings(original, left) { return right }
    if prior != nil && sameSpellings(original, right) { return left }

    let keyFor = tagKeys([original, left, right])
    func byName(_ names: [String]) -> [String: String] {
      Dictionary(names.map { (keyFor($0), $0) }, uniquingKeysWith: { _, last in last })
    }
    let before = byName(original)
    let incoming = byName(right)
    var tags = byName(left)
    for key in before.keys where incoming[key] == nil { tags[key] = nil }
    for (key, name) in incoming {
      if before[key] != nil && tags[key] == nil { continue }
      if before[key]?.utf8.elementsEqual(name.utf8) != true { tags[key] = name }
    }
    var seen = Set<String>()
    let keys = (left + right).map(keyFor).filter { seen.insert($0).inserted }
    return keys.compactMap { tags[$0] }
  }

  private static func slot(_ base: JSON?, _ ours: JSON?, _ theirs: JSON?, _ oursWins: Bool) -> JSON? {
    if ours == theirs { return ours }
    if base == ours { return theirs }
    if base == theirs { return ours }
    /// An edit beats a delete, so nothing written on one device disappears because another removed it.
    guard let ours else { return theirs }
    guard let theirs else { return ours }
    if case .object(let left) = ours, case .object(let right) = theirs {
      if case .object(let root) = base {
        return records(root, left, right, oursWins)
      }
      return records([:], left, right, oursWins)
    }
    if let left = idList(ours), let right = idList(theirs) {
      return idLists(idList(base) ?? [], left, right, oursWins)
    }
    return oursWins ? ours : theirs
  }

  private static func records(
    _ base: [String: JSON], _ ours: [String: JSON], _ theirs: [String: JSON], _ oursWins: Bool
  ) -> JSON {
    var merged: [String: JSON] = [:]
    for key in Set(ours.keys).union(theirs.keys) {
      if let value = slot(base[key], ours[key], theirs[key], oursWins) {
        merged[key] = value
      }
    }
    return .object(merged)
  }

  /// Arrays whose items are all records with a unique string `id`, such as folders or saved views.
  private static func idList(_ value: JSON?) -> [(id: String, value: JSON)]? {
    guard case .array(let items) = value, !items.isEmpty else { return nil }
    var seen = Set<String>()
    var out: [(id: String, value: JSON)] = []
    for item in items {
      guard let id = item["id"]?.string, seen.insert(id).inserted else { return nil }
      out.append((id, item))
    }
    return out
  }

  private static func idLists(
    _ base: [(id: String, value: JSON)], _ ours: [(id: String, value: JSON)],
    _ theirs: [(id: String, value: JSON)], _ oursWins: Bool
  ) -> JSON {
    let baseItems = Dictionary(base.map { ($0.id, $0.value) }, uniquingKeysWith: { first, _ in first })
    let ourItems = Dictionary(ours.map { ($0.id, $0.value) }, uniquingKeysWith: { first, _ in first })
    let theirItems = Dictionary(theirs.map { ($0.id, $0.value) }, uniquingKeysWith: { first, _ in first })
    let ids = ours.map(\.id) + theirs.map(\.id).filter { ourItems[$0] == nil }
    return .array(
      ids.compactMap { slot(baseItems[$0], ourItems[$0], theirItems[$0], oursWins) })
  }
}

import Foundation

/// One change the phone makes to a Save's `info.json`. Every other field is kept as it is.
public enum SaveEdit: Sendable, Equatable {
  case title(String)
  case notes(String)
  case tags([String])
  /// 0 clears the rating.
  case rating(Int)
  case favorite(Bool)
  case folders([String])
  case trash
  case restore

  func apply(to record: inout JSON, now: Date) {
    switch self {
    case .title(let text): record["title"] = Self.text(text)
    case .notes(let text): record["notes"] = Self.text(text)
    case .tags(let tags): record["tags"] = .array(Self.tagList(tags).map { .string($0) })
    case .rating(let rating):
      Self.userData(&record) { $0["rating"] = rating > 0 ? .number(Double(min(5, rating))) : .null }
    case .favorite(let favorite):
      Self.userData(&record) { $0["favorite"] = .bool(favorite) }
    case .folders(let ids):
      var seen = Set<String>()
      record["folderIds"] = .array(ids.filter { seen.insert($0).inserted }.map { .string($0) })
    case .trash: record["deletedAt"] = .string(LibraryWriter.iso(now))
    case .restore: record["deletedAt"] = .null
    }
  }

  /// Trimmed, and null when empty, as Pond on a computer stores a cleared field.
  private static func text(_ value: String) -> JSON {
    let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
    return trimmed.isEmpty ? .null : .string(trimmed)
  }

  /// Tags trimmed, without blanks or repeats that differ only in case.
  public static func tagList(_ tags: [String]) -> [String] {
    var seen = Set<String>()
    return tags.compactMap { raw in
      let tag = raw.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !tag.isEmpty, seen.insert(tag.lowercased()).inserted else { return nil }
      return tag
    }
  }

  /// `userData` must be whole for a computer to read it, so a missing one starts from its defaults.
  private static func userData(_ record: inout JSON, _ change: (inout JSON) -> Void) {
    var data: JSON = record["userData"] ?? .object([:])
    if case .object = data {} else { data = .object([:]) }
    let defaults: [String: JSON] = [
      "rating": .null, "favorite": .bool(false), "dominantColors": .array([]), "primaryColor": .null,
      "rotate": .number(0), "flipX": .bool(false), "flipY": .bool(false), "crop": .null,
    ]
    for (key, value) in defaults where data[key] == nil { data[key] = value }
    change(&data)
    record["userData"] = data
  }
}

/// A folder from the Library's `organization.json`.
public struct LibraryFolder: Hashable, Sendable, Identifiable {
  public var id: String
  public var parentId: String?
  public var name: String
  public var color: String?
  public var sortOrder: Double

  init?(_ json: JSON) {
    guard let id = json["id"]?.string, !id.isEmpty else { return nil }
    self.id = id
    parentId = json["parent_id"]?.string
    name = json["name"]?.string ?? "Untitled"
    color = json["color"]?.string
    sortOrder = json["sort_order"]?.number ?? 0
  }

  /// Folders in the order a sidebar shows them: each parent, then its children, by sort order then name.
  public static func tree(_ folders: [LibraryFolder]) -> [(folder: LibraryFolder, depth: Int)] {
    let ids = Set(folders.map(\.id))
    let children = Dictionary(grouping: folders) { folder in
      folder.parentId.flatMap { ids.contains($0) ? $0 : nil } ?? ""
    }
    var out: [(LibraryFolder, Int)] = []
    var visited = Set<String>()
    func walk(_ parent: String, _ depth: Int) {
      let sorted = (children[parent] ?? []).sorted {
        $0.sortOrder != $1.sortOrder
          ? $0.sortOrder < $1.sortOrder : $0.name.localizedStandardCompare($1.name) == .orderedAscending
      }
      for folder in sorted where visited.insert(folder.id).inserted {
        out.append((folder, depth))
        walk(folder.id, depth + 1)
      }
    }
    walk("", 0)
    return out
  }
}

/// The Library's `settings.json`, where the desktop keeps each folder's view.
enum LibrarySettings {
  static let path = "settings.json"

  /// Folder ids marked for Quick Access, by `quickAccessOrder`, unordered ones last.
  static func quickAccess(_ document: JSON?) -> [String] {
    guard case .object(let views)? = document?["data"]?["folderViews"] else { return [] }
    return views
      .compactMap { id, view -> (id: String, order: Double)? in
        guard view["quickAccess"] == .bool(true) else { return nil }
        return (id, view["quickAccessOrder"]?.number ?? .greatestFiniteMagnitude)
      }
      .sorted { $0.order != $1.order ? $0.order < $1.order : $0.id < $1.id }
      .map(\.id)
  }
}

enum Organization {
  static let path = "organization.json"

  static func folders(_ document: JSON?) -> [LibraryFolder] {
    (document?["data"]?["folders"]?.array ?? []).compactMap(LibraryFolder.init)
  }

  /// Adds a folder, making the document when the Library has none yet.
  static func adding(
    _ document: JSON?, name: String, parentId: String?, id: String, now: Date
  ) -> JSON {
    var doc = document ?? .object(["schemaVersion": .number(1)])
    var data = doc["data"] ?? .object([:])
    var folders = data["folders"]?.array ?? []
    let siblings = folders.filter { $0["parent_id"]?.string == parentId }
    let order = (siblings.compactMap { $0["sort_order"]?.number }.max() ?? -1) + 1
    let ms = (now.timeIntervalSince1970 * 1000).rounded()
    folders.append(
      .object([
        "id": .string(id), "parent_id": parentId.map { .string($0) } ?? .null,
        "name": .string(name), "color": .null, "sort_order": .number(order), "created_at": .number(ms),
      ]))
    data["folders"] = .array(folders)
    if data["folderMetadata"] == nil { data["folderMetadata"] = .array([]) }
    if data["views"] == nil { data["views"] = .array([]) }
    doc["data"] = data
    doc["updatedAt"] = .number(ms)
    return doc
  }

  static func renaming(_ document: JSON, id: String, to name: String, now: Date) -> JSON {
    var doc = document
    var data = doc["data"] ?? .object([:])
    data["folders"] = .array(
      (data["folders"]?.array ?? []).map { folder in
        guard folder["id"]?.string == id else { return folder }
        var renamed = folder
        renamed["name"] = .string(name)
        return renamed
      })
    doc["data"] = data
    doc["updatedAt"] = .number((now.timeIntervalSince1970 * 1000).rounded())
    return doc
  }

  /// A ULID, as Pond on a computer names folders: 48 bits of time, then 80 random bits, in Crockford base 32.
  static func newId(now: Date = Date()) -> String {
    let alphabet = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ")
    var time = UInt64(now.timeIntervalSince1970 * 1000)
    var out = [Character](repeating: "0", count: 26)
    for index in stride(from: 9, through: 0, by: -1) {
      out[index] = alphabet[Int(time % 32)]
      time /= 32
    }
    for index in 10..<26 { out[index] = alphabet[Int.random(in: 0..<32)] }
    return String(out)
  }
}

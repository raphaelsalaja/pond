import Foundation
import ImageIO
import Observation
import PondSync
import UIKit
import VisionKit
import WidgetKit

/// The open Library: what the grid shows, search, refreshing, and files on demand.
@Observable @MainActor
final class LibraryModel {
  /// Where the Library is read from.
  enum Source {
    case bucket(SavedLibrary)
    /// A Library folder opened in place, and the folder it resolved to.
    case folder(FolderLink, URL)
  }

  let source: Source
  private let library: SyncedLibrary
  private let cache: FileCache
  private let databaseURL: URL
  /// The grid's images, decoded and kept in memory.
  let thumbnails: ThumbnailStore
  private static let pageSize = 300

  private(set) var saves: [SaveSummary] = []
  /// Saves outside Trash.
  private(set) var total = 0
  /// How many Saves the current scope holds, before the search text.
  private(set) var scopeCount = 0
  private(set) var folders: [LibraryFolder] = []
  private(set) var folderCounts: [String: Int] = [:]
  private(set) var tags: [Facet] = []
  private(set) var sites: [Facet] = []
  private(set) var favoriteCount = 0
  private(set) var unsortedCount = 0
  private(set) var untaggedCount = 0
  private(set) var recentCount = 0
  private(set) var trashCount = 0
  /// Folders pinned to Quick Access on the desktop, in its order.
  private(set) var quickAccess: [LibraryFolder] = []
  /// Why the last edit didn't reach the bucket.
  var editFailure: String?
  private(set) var refreshing = false
  private(set) var refreshedOnce = false
  private(set) var pulledAt: Date?
  private(set) var error: String?
  /// Links and photos sent from a phone that no computer has turned into Saves yet.
  private(set) var pending: [PendingRequest] = []
  /// How many sends are still going up to the bucket.
  private(set) var sending = 0
  private var hasMore = true
  /// The query the grid shows now.
  private var shownQuery: SaveQuery?
  /// What had changed in the Library when the grid and the sidebar were last read.
  private var gridRead: LibraryChanges?
  private var sidebarRead: LibraryChanges?
  var query = "" {
    didSet { if query != oldValue { reload() } }
  }
  var scope: SaveQuery.Scope = .all {
    didSet { if scope != oldValue { reload() } }
  }
  var kind: SaveQuery.Kind = .any {
    didSet { if kind != oldValue { reload() } }
  }
  var sort: SaveQuery.Sort = .newest {
    didSet { if sort != oldValue { reload() } }
  }
  /// Grid or list, kept between launches.
  var layout = LibraryLayout(rawValue: UserDefaults.standard.string(forKey: "libraryLayout") ?? "") ?? .grid {
    didSet { UserDefaults.standard.set(layout.rawValue, forKey: "libraryLayout") }
  }
  /// The grid's column count, kept between launches. Zero until the screen picks one for its width.
  var columns = UserDefaults.standard.integer(forKey: "gridColumns") {
    didSet { UserDefaults.standard.set(columns, forKey: "gridColumns") }
  }

  var currentQuery: SaveQuery { SaveQuery(scope: scope, kind: kind, sort: sort, text: query) }

  /// The bucket's details, or nil for a Library folder.
  var saved: SavedLibrary? {
    if case .bucket(let saved) = source { return saved }
    return nil
  }

  /// Opens a Library folder in place. Access to it lasts until `removeLocalCopy`.
  init(folder link: FolderLink) throws {
    var stale = false
    let url = try URL(resolvingBookmarkData: link.bookmark, bookmarkDataIsStale: &stale)
    _ = url.startAccessingSecurityScopedResource()
    source = .folder(link, url)
    let support = URL.applicationSupportDirectory.appending(path: "Libraries")
    databaseURL = support.appending(path: "folder-\(link.libraryId).db")
    cache = FileCache(folder: URL.cachesDirectory.appending(path: "Pond/folder-\(link.libraryId)"))
    library = try SyncedLibrary(folder: url, database: databaseURL)
    thumbnails = ThumbnailStore(library: library, cache: cache)
    reload(sidebar: true)
  }

  init(saved: SavedLibrary) throws {
    source = .bucket(saved)
    let id = saved.manifest.libraryId
    let support = URL.applicationSupportDirectory.appending(path: "Pond")
    databaseURL = support.appending(path: "\(id).db")
    cache = FileCache(folder: URL.cachesDirectory.appending(path: "Pond/\(id)"))
    library = try SyncedLibrary(
      remote: saved.place.store, keys: LibraryKeys(libraryKey: saved.libraryKey),
      manifest: saved.manifest, database: databaseURL, deviceName: UIDevice.current.name)
    thumbnails = ThumbnailStore(library: library, cache: cache)
    reload(sidebar: true)
  }

  /// Reads what's new from the bucket. Errors stay on screen until the next refresh works.
  func refresh() async {
    guard !refreshing else { return }
    refreshing = true
    /// A first open indexes in batches; show each as it lands until the first page is full,
    /// rather than an empty grid until the end.
    let filling: Task<Void, Never>? =
      saves.count < Self.pageSize
      ? Task { [weak self] in
        while !Task.isCancelled {
          try? await Task.sleep(for: .seconds(1))
          guard let self, !Task.isCancelled, saves.count < Self.pageSize else { return }
          reload()
        }
      } : nil
    defer {
      refreshing = false
      filling?.cancel()
    }
    do {
      try await sendOutbox()
      try await library.refresh()
      error = nil
    } catch {
      if case .folder = source {
        self.error = "Couldn't read the Library folder. Check that iCloud Drive is on, or open it again from Settings."
      } else {
        self.error = ConnectFailure(error).message
      }
    }
    refreshedOnce = true
    pulledAt = try? await library.pulledAt()
    reload(sidebar: true)
    await updateWidget()
    await keepOffline()
  }

  /// A Save by its id, as a widget link names it.
  func save(id: String) async -> SaveSummary? {
    try? await library.save(folder: "items/\(id).info")
  }

  // MARK: Widget

  /// Leaves the newest Saves and their images where the widget reads them, and reloads it when they change.
  func updateWidget() async {
    let recent = (try? await library.saves(SaveQuery(), limit: 8)) ?? []
    try? FileManager.default.createDirectory(at: WidgetStore.folder, withIntermediateDirectories: true)
    var items: [WidgetSave] = []
    for save in recent {
      let image = await thumbnail(save, maxPixels: 400)
      if let data = image?.jpegData(compressionQuality: 0.8) {
        try? data.write(to: WidgetStore.imageURL(save.saveId), options: .atomic)
      }
      let aspect = image.map { Double($0.size.width / max(1, $0.size.height)) } ?? 1
      items.append(WidgetSave(id: save.saveId, title: save.title, aspect: aspect, hasImage: image != nil))
    }
    guard items != WidgetStore.read() else { return }
    try? WidgetStore.write(items)
    WidgetCenter.shared.reloadAllTimelines()
  }

  // MARK: Offline

  /// Keeps every favorite's images and videos downloaded, so they open without a connection.
  var keepFavorites: Bool = UserDefaults.standard.bool(forKey: "keepFavorites") {
    didSet {
      UserDefaults.standard.set(keepFavorites, forKey: "keepFavorites")
      Task { await keepOffline() }
    }
  }

  /// Downloads what `keepFavorites` keeps, and lets the cache drop files that are no longer favorites.
  func keepOffline() async {
    guard keepFavorites else {
      cache.setPinned([])
      return
    }
    let favorites = (try? await library.saves(SaveQuery(scope: .favorites), limit: 100_000)) ?? []
    var wanted: [(SaveSummary, SaveFile)] = []
    var names = Set<String>()
    for save in favorites {
      for file in save.media + [save.thumbnail].compactMap({ $0 }) {
        guard let entry = try? await library.version(folder: save.folder, file: file) else { continue }
        names.insert(cache.url(sha256: entry.sha256, name: file.path).lastPathComponent)
        wanted.append((save, file))
      }
    }
    cache.setPinned(names)
    for (save, file) in wanted where keepFavorites {
      _ = try? await fileURL(save, file)
    }
  }

  /// Reads the grid again for the current scope, filters and search. It reads on the index's own
  /// connection, off the main thread, so it never waits on a refresh. `sidebar` also counts
  /// folders, tags and sites again, which only a refresh or an edit changes.
  func reload(sidebar: Bool = false) {
    let query = currentQuery
    let reader = library.reader
    let changes = library.changes
    /// The same scope again, such as after an edit, keeps every page already read, so the grid
    /// stays where it was scrolled.
    let limit = query == shownQuery ? max(Self.pageSize, saves.count) : Self.pageSize
    Task {
      let (found, count) = await Task.detached(priority: .userInitiated) {
        let found = (try? reader.saves(query, limit: limit)) ?? []
        return (found, found.count < limit ? found.count : ((try? reader.count(query)) ?? found.count))
      }.value
      guard query == currentQuery else { return }
      saves = found
      shownQuery = query
      gridRead = changes
      hasMore = found.count == limit
      scopeCount = count
      if pulledAt == nil { pulledAt = try? await library.pulledAt() }
      if sidebar {
        pending = (try? await library.pendingRequests()) ?? pending
        await reloadSidebar()
      }
    }
  }

  /// Reads the grid and sidebar again after a Save's screen closes, unless nothing changed since they were last read.
  func reloadIfChanged() {
    let changes = library.changes
    /// A refresh adds Saves as it goes, and a Library folder can change on disk without one, so both always read again.
    if saved != nil, !refreshing, !changes.isNewer(than: gridRead, searching: !query.isEmpty),
      !changes.isNewer(than: sidebarRead)
    {
      return
    }
    reload(sidebar: true)
  }

  /// Refreshes only the tag list, which a Save screen can do while it's open without rebuilding itself.
  func reloadTags() async {
    tags = (try? await library.tags()) ?? tags
  }

  /// Folders, tags, sites and the counts beside them, read off the main thread.
  private func reloadSidebar() async {
    let reader = library.reader
    let changes = library.changes
    let counts = await Task.detached(priority: .userInitiated) {
      (
        total: try? reader.count(),
        favorites: try? reader.count(SaveQuery(scope: .favorites)),
        unsorted: try? reader.count(SaveQuery(scope: .unsorted)),
        untagged: try? reader.count(SaveQuery(scope: .untagged)),
        recent: try? reader.count(SaveQuery(scope: .recentlyAdded)),
        trash: try? reader.count(SaveQuery(scope: .trash)),
        folders: try? reader.folderCounts(),
        tags: try? reader.tags(),
        sites: try? reader.sites()
      )
    }.value
    sidebarRead = changes
    total = counts.total ?? total
    favoriteCount = counts.favorites ?? favoriteCount
    unsortedCount = counts.unsorted ?? unsortedCount
    untaggedCount = counts.untagged ?? untaggedCount
    recentCount = counts.recent ?? recentCount
    trashCount = counts.trash ?? trashCount
    folderCounts = counts.folders ?? folderCounts
    tags = counts.tags ?? tags
    sites = counts.sites ?? sites
    folders = (try? await library.folders()) ?? folders
    if let ids = try? await library.quickAccess() {
      let byId = Dictionary(folders.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
      quickAccess = ids.compactMap { byId[$0] }
    }
  }

  /// Loads the next page when the grid nears its end.
  func loadMore(after save: SaveSummary) {
    guard hasMore, save.id == saves.last?.id else { return }
    hasMore = false
    let query = currentQuery
    let offset = saves.count
    let reader = library.reader
    let pageSize = Self.pageSize
    Task {
      let next = await Task.detached(priority: .userInitiated) {
        (try? reader.saves(query, limit: pageSize, offset: offset)) ?? []
      }.value
      guard query == currentQuery else { return }
      saves.append(contentsOf: next)
      hasMore = next.count == Self.pageSize
    }
  }

  func title(of scope: SaveQuery.Scope) -> String {
    switch scope {
    case .all: "All"
    case .favorites: "Favorites"
    case .unsorted: "Uncategorized"
    case .untagged: "Untagged"
    case .recentlyAdded: "Recently Added"
    case .trash: "Trash"
    case .tag(let tag): tag
    case .site(let site): site
    case .folder(let id): folders.first { $0.id == id }?.name ?? "Folder"
    }
  }

  func folderName(_ id: String) -> String? { folders.first { $0.id == id }?.name }

  // MARK: Editing

  /// The Save as the index holds it now.
  func current(_ save: SaveSummary) async -> SaveSummary {
    (try? await library.save(folder: save.folder)) ?? save
  }

  /// Writes `edits` to the Save and returns it as it is now, or nil with `editFailure` set.
  /// `refreshLists: false` leaves the grid and sidebar as they are, for a screen that calls `reloadIfChanged()` when it closes:
  /// changing them while a Save is open rebuilds its screen and ends typing.
  @discardableResult
  func edit(_ save: SaveSummary, _ edits: [SaveEdit], refreshLists: Bool = true) async -> SaveSummary? {
    do {
      let updated = try await library.edit(folder: save.folder, edits)
      guard refreshLists else { return updated }
      if let index = saves.firstIndex(where: { $0.folder == save.folder }) {
        if matches(updated) {
          saves[index] = updated
        } else {
          saves.remove(at: index)
          scopeCount = max(0, scopeCount - 1)
        }
      }
      await reloadSidebar()
      return updated
    } catch {
      editFailure = EditFailure(error).message
      return nil
    }
  }

  /// Whether a Save belongs in the current scope, so an edit that moves it out drops it from the grid.
  private func matches(_ save: SaveSummary) -> Bool {
    switch scope {
    case .trash: return save.trashed
    case _ where save.trashed: return false
    case .all: return true
    case .favorites: return save.favorite
    case .unsorted: return save.folderIds.isEmpty
    case .untagged: return save.tags.isEmpty
    case .recentlyAdded: return true
    case .folder(let id): return save.folderIds.contains(id)
    case .tag(let tag): return save.tags.contains(tag)
    case .site: return true
    }
  }

  func deleteForever(_ save: SaveSummary) async {
    do {
      try await library.deleteForever(folder: save.folder)
      saves.removeAll { $0.folder == save.folder }
      await reloadSidebar()
    } catch {
      editFailure = EditFailure(error).message
    }
  }

  @discardableResult
  func createFolder(name: String, parentId: String? = nil) async -> LibraryFolder? {
    do {
      let folder = try await library.createFolder(name: name, parentId: parentId)
      await reloadSidebar()
      return folder
    } catch {
      editFailure = EditFailure(error).message
      return nil
    }
  }

  func renameFolder(_ folder: LibraryFolder, to name: String) async {
    do {
      try await library.renameFolder(id: folder.id, to: name)
      await reloadSidebar()
    } catch {
      editFailure = EditFailure(error).message
    }
  }

  // MARK: Saving

  /// Sends a link for a computer to capture. Throws with a message to show when it can't be sent.
  func saveLink(_ url: URL) async throws(SendFailure) {
    sending += 1
    defer { sending -= 1 }
    do {
      try await library.requestLink(url, deviceName: UIDevice.current.name)
    } catch {
      throw SendFailure(error)
    }
    reload(sidebar: true)
  }

  /// Sends each file as its own Save. Stops at the first one that can't be sent.
  func saveFiles(_ files: [URL]) async throws(SendFailure) {
    sending += files.count
    defer { sending -= files.count }
    for file in files {
      do {
        try await library.requestFiles([file], deviceName: UIDevice.current.name)
      } catch {
        reload(sidebar: true)
        throw SendFailure(error)
      }
    }
    reload(sidebar: true)
  }

  /// Sends what the share extension couldn't, oldest first. Stops at the first that fails, to try again next refresh.
  private func sendOutbox() async throws {
    let device = UIDevice.current.name
    for item in Outbox.items() {
      if let link = item.link {
        try await library.requestLink(link, deviceName: device)
      } else if !item.files.isEmpty {
        try await library.requestFiles(item.files, deviceName: device)
      }
      Outbox.remove(item.folder)
    }
  }

  // MARK: Files

  /// A Save's file on disk, downloaded and decrypted the first time it's asked for.
  func fileURL(_ save: SaveSummary, _ file: SaveFile) async throws -> URL {
    /// A file already downloaded opens without waiting on a refresh.
    if let sha = library.reader.fileVersion(folder: save.folder, file: file),
      let cached = cache.cached(sha256: sha, name: file.path)
    {
      return cached
    }
    guard let entry = try await library.version(folder: save.folder, file: file) else {
      throw SyncError.missingObject(file.path)
    }
    if let cached = cache.cached(sha256: entry.sha256, name: file.path) { return cached }
    let data = try await library.fileData(entry)
    return try cache.store(data, sha256: entry.sha256, name: file.path)
  }

  /// Reads the text in a Save's image once, on this iPhone, so search finds it before the computer
  /// has read it too.
  func recognizeText(in save: SaveSummary, image: UIImage) async {
    guard ImageAnalyzer.isSupported, (try? await library.recognizedText(folder: save.folder)) == nil else { return }
    let analysis = try? await ImageAnalyzer().analyze(image, configuration: .init([.text]))
    guard let analysis else { return }
    try? await library.setRecognizedText(folder: save.folder, text: analysis.transcript)
  }

  /// A downsampled image for the grid, so a 40 MB photo never decodes at full size.
  func thumbnail(_ save: SaveSummary, maxPixels: CGFloat) async -> UIImage? {
    await thumbnails.image(save, pixels: maxPixels)
  }

  nonisolated static func downsample(_ url: URL, maxPixels: CGFloat) -> UIImage? {
    ThumbnailStore.downsample(url, maxPixels: maxPixels)
  }

  // MARK: Storage

  func cacheSize() async -> Int64 {
    let cache = cache
    return await Task.detached { cache.size() }.value
  }

  func clearCache() async {
    let cache = cache
    await Task.detached { cache.clear() }.value
    thumbnails.removeAll()
  }

  /// Deletes this iPhone's index and downloaded files. The bucket isn't touched.
  func removeLocalCopy() {
    if case .folder(_, let url) = source { url.stopAccessingSecurityScopedResource() }
    let cache = cache
    Task.detached { cache.clear() }
    try? WidgetStore.write([])
    WidgetCenter.shared.reloadAllTimelines()
    for suffix in ["", "-wal", "-shm"] {
      try? FileManager.default.removeItem(at: URL(filePath: databaseURL.path(percentEncoded: false) + suffix))
    }
  }

  /// Settings' name for where the Library is, and the line under it.
  /// Where the Library stays when this iPhone lets go of it, as in "stays in Pond Sync".
  var keeper: String {
    switch saved?.place {
    case nil: "in its folder"
    case .bucket?: "in the bucket"
    case .pondSync?: "in Pond Sync"
    }
  }

  var locationLabel: String {
    switch source {
    case .folder: return "Folder"
    case .bucket(let saved):
      if case .pondSync = saved.place { return "Pond Sync" }
      return "Bucket"
    }
  }

  var locationLine: String {
    switch source {
    case .folder(let link, _):
      return link.name
    case .bucket(let saved):
      switch saved.place {
      case .bucket(let bucket):
        let host = URL(string: bucket.endpoint)?.host() ?? "Amazon S3"
        return "\(bucket.bucket) at \(host)"
      case .pondSync(let settings):
        return settings.email
      }
    }
  }
}

/// Why an edit didn't reach the bucket.
struct EditFailure: Error {
  let message: String

  init(_ error: Error) {
    message = switch ConnectFailure(error) {
    case .unreachable: "Couldn't save the change. Check your connection and try again."
    case .keysRejected: "The bucket refused this iPhone's keys. Connect again in Settings."
    default: "Couldn't save the change to the bucket. Try again."
    }
  }
}

/// Why a link or photo didn't reach the bucket.
struct SendFailure: Error {
  let message: String

  init(_ error: Error) {
    message = switch ConnectFailure(error) {
    case .unreachable: "Couldn't send. Check your connection and try again."
    case .keysRejected: "The bucket refused this iPhone's keys. Connect again in Settings."
    default: "Couldn't send to the bucket. Try again."
    }
  }

  init(message: String) { self.message = message }
}

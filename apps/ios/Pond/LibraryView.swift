import PhotosUI
import PondSync
import SwiftUI

/// Folders, tags and sites beside the grid on iPad; on iPhone the sidebar is one step back from the grid.
struct LibraryView: View {
  @Bindable var library: LibraryModel
  @State private var column = NavigationSplitViewColumn.detail
  @State private var path = NavigationPath()
  @State private var router = Router.shared

  var body: some View {
    NavigationSplitView(preferredCompactColumn: $column) {
      Sidebar(library: library)
    } detail: {
      NavigationStack(path: $path) {
        SaveGrid(library: library) { path.append($0) }
          .navigationDestination(for: SaveSummary.self) { save in
            /// A new Save from a widget link replaces the one on screen, so it gets a new pager.
            SavePager(library: library, current: save).id(save.folder)
          }
      }
    }
    .onChange(of: library.scope) { path = NavigationPath() }
    .onChange(of: router.openSave, initial: true) { openRequested() }
    .onChange(of: router.search, initial: true) {
      guard let text = router.search else { return }
      router.search = nil
      library.scope = .all
      path = NavigationPath()
      column = .detail
      library.query = text
    }
    .onChange(of: router.outboxChanged) { Task { await library.refresh() } }
    .alert(
      "Couldn't Save Change",
      isPresented: Binding(get: { library.editFailure != nil }, set: { if !$0 { library.editFailure = nil } })
    ) {
      Button("OK") {}
    } message: {
      Text(library.editFailure ?? "")
    }
  }
}

extension LibraryView {
  /// Opens the Save a widget link named, on top of the grid.
  private func openRequested() {
    guard let id = router.openSave else { return }
    router.openSave = nil
    Task {
      guard let save = await library.save(id: id) else { return }
      column = .detail
      path = NavigationPath()
      path.append(save)
    }
  }
}

/// The Saves in the chosen scope, in columns that keep each image's shape.
struct SaveGrid: View {
  @Bindable var library: LibraryModel
  let open: (SaveSummary) -> Void
  @State private var showingSettings = false
  @State private var addingLink = false
  @State private var pickingPhotos = false
  @State private var picked: [PhotosPickerItem] = []
  @State private var sendFailure: String?
  @State private var filing: SaveSummary?
  @State private var deleting: SaveSummary?
  @Environment(\.horizontalSizeClass) private var sizeClass

  var body: some View {
    content
      .navigationTitle(library.title(of: library.scope))
      .searchable(text: $library.query, prompt: "Search")
      .refreshable { await library.refresh() }
      .toolbar {
        ToolbarItem(placement: .topBarTrailing) {
          FilterMenu(library: library, columns: columns, regular: sizeClass == .regular)
        }
        if library.scope != .trash {
          ToolbarItem(placement: .topBarTrailing) {
            Menu("Add", systemImage: "plus") {
              Button("Save Link…", systemImage: "link") { addingLink = true }
              Button("Save Photos…", systemImage: "photo.on.rectangle") { pickingPhotos = true }
            }
          }
        }
        ToolbarItem(placement: .topBarTrailing) {
          Button("Settings", systemImage: "gearshape") { showingSettings = true }
        }
      }
      .sheet(isPresented: $addingLink) { AddLinkView(library: library) }
      .photosPicker(
        isPresented: $pickingPhotos, selection: $picked, maxSelectionCount: 20,
        matching: .any(of: [.images, .videos]), preferredItemEncoding: .current)
      .onChange(of: picked) { send(picked) }
      .alert(
        "Couldn't Send", isPresented: Binding(get: { sendFailure != nil }, set: { if !$0 { sendFailure = nil } })
      ) {
        Button("OK") {}
      } message: {
        Text(sendFailure ?? "")
      }
      .sheet(isPresented: $showingSettings) {
        SettingsView(library: library)
      }
      .sheet(item: $filing) { save in
        FolderPicker(library: library, save: save)
      }
      .deleteForeverDialog(library: library, save: $deleting)
  }

  /// Sends each picked photo or video as its own Save, under the name Photos gave it.
  private func send(_ items: [PhotosPickerItem]) {
    guard !items.isEmpty else { return }
    picked = []
    Task {
      var files: [URL] = []
      for item in items {
        if let media = try? await item.loadTransferable(type: PickedMedia.self) { files.append(media.url) }
      }
      defer { for file in files { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) } }
      do throws(SendFailure) {
        guard !files.isEmpty else { throw SendFailure(message: "Couldn't read those photos. Try again.") }
        try await library.saveFiles(files)
      } catch {
        sendFailure = error.message
      }
    }
  }

  private var showsPending: Bool {
    (!library.pending.isEmpty || library.sending > 0) && library.scope == .all && library.query.isEmpty
  }

  @ViewBuilder
  private var content: some View {
    if library.saves.isEmpty && !showsPending {
      if !library.query.isEmpty {
        ContentUnavailableView.search(text: library.query)
      } else if let error = library.error {
        ContentUnavailableView {
          Label("Couldn't Read the Bucket", systemImage: "exclamationmark.icloud")
        } description: {
          Text(error)
        } actions: {
          Button("Try Again") { Task { await library.refresh() } }
        }
      } else if !library.refreshedOnce || library.refreshing {
        ProgressView("Reading Your Library")
      } else {
        empty
      }
    } else {
      SaveCollection(
        saves: library.saves, layout: library.layout, columns: columns, store: library.thumbnails,
        headerID: headerID, header: { header }, actions: actions
      )
      .ignoresSafeArea(.container, edges: [.top, .bottom])
    }
  }

  /// The column count: the one last pinched to, else what suits the width.
  private var columns: Binding<Int> {
    Binding(
      get: {
        let steps = GridDensity.steps(regular: sizeClass == .regular)
        return steps.contains(library.columns) ? library.columns : steps[sizeClass == .regular ? 1 : 0]
      },
      set: { library.columns = $0 })
  }

  private var actions: GridActions {
    GridActions(
      open: open,
      nearEnd: { library.loadMore(after: $0) },
      refresh: { await library.refresh() },
      edit: { save, edits in Task { await library.edit(save, edits) } },
      file: { filing = $0 },
      deleteForever: { deleting = $0 })
  }

  /// What the header shows, so it's measured again when that changes.
  private var headerID: String {
    var parts: [String] = []
    if let error = library.error { parts.append("error:\(error)") }
    if library.scope == .trash { parts.append("trash") }
    if showsPending { parts.append("pending:\(library.pending.map(\.id).joined(separator: ","))+\(library.sending)") }
    return parts.joined(separator: "|")
  }

  @ViewBuilder
  private var header: some View {
    VStack(alignment: .leading, spacing: 4) {
      if let error = library.error {
        Label(error, systemImage: "exclamationmark.icloud")
          .font(.footnote).foregroundStyle(.secondary)
      }
      if library.scope == .trash {
        Text("Saves stay in Trash until you delete them permanently, here or on your computer.")
          .font(.footnote).foregroundStyle(.secondary)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      if showsPending {
        PendingSection(pending: library.pending, sending: library.sending)
      }
    }
    .padding(.horizontal, 12)
    .padding(.bottom, 4)
  }

  @ViewBuilder
  private var empty: some View {
    switch library.scope {
    case .all:
      if library.kind == .any {
        ContentUnavailableView(
          "No Saves Yet", systemImage: "tray",
          description: Text("Saves from your computer appear here after it syncs."))
      } else {
        filteredEmpty
      }
    case .favorites:
      ContentUnavailableView(
        "No Favorites", systemImage: "heart",
        description: Text("Tap the heart on a Save to keep it here."))
    case .trash:
      ContentUnavailableView("Trash Is Empty", systemImage: "trash")
    case .folder:
      ContentUnavailableView(
        "Folder Is Empty", systemImage: "folder",
        description: Text("Add Saves to this folder from a Save's menu."))
    default:
      filteredEmpty
    }
  }

  private var filteredEmpty: some View {
    ContentUnavailableView {
      Label("No Matching Saves", systemImage: "line.3.horizontal.decrease.circle")
    } actions: {
      if library.kind != .any {
        Button("Show All Kinds") { library.kind = .any }
      }
    }
  }
}

/// What kind of Saves to show, and in what order.
private struct FilterMenu: View {
  @Bindable var library: LibraryModel
  @Binding var columns: Int
  let regular: Bool

  var body: some View {
    Menu {
      Picker("View", selection: $library.layout) {
        Label("Grid", systemImage: "square.grid.2x2").tag(LibraryLayout.grid)
        Label("List", systemImage: "list.bullet").tag(LibraryLayout.list)
      }
      .pickerStyle(.inline)
      if library.layout == .grid {
        let steps = GridDensity.steps(regular: regular)
        let index = steps.firstIndex(of: columns) ?? 0
        ControlGroup {
          Button("Zoom Out", systemImage: "minus.magnifyingglass") { columns = steps[index + 1] }
            .disabled(index >= steps.count - 1)
          Button("Zoom In", systemImage: "plus.magnifyingglass") { columns = steps[index - 1] }
            .disabled(index == 0)
        }
      }
      Picker("Kind", selection: $library.kind) {
        Label("All Kinds", systemImage: "square.grid.2x2").tag(SaveQuery.Kind.any)
        Label("Images", systemImage: "photo").tag(SaveQuery.Kind.images)
        Label("Videos", systemImage: "play.rectangle").tag(SaveQuery.Kind.videos)
        Label("Links", systemImage: "link").tag(SaveQuery.Kind.links)
        Label("Other", systemImage: "doc").tag(SaveQuery.Kind.other)
      }
      Picker("Sort", selection: $library.sort) {
        Text("Newest First").tag(SaveQuery.Sort.newest)
        Text("Oldest First").tag(SaveQuery.Sort.oldest)
        Text("Title").tag(SaveQuery.Sort.title)
        Text("Rating").tag(SaveQuery.Sort.rating)
      }
    } label: {
      Label(
        "Filter and Sort",
        systemImage: library.kind == .any && library.sort == .newest
          ? "line.3.horizontal.decrease.circle" : "line.3.horizontal.decrease.circle.fill")
    }
  }
}

/// The actions a Save offers in a menu: in the grid's context menu and on the Save itself.
struct SaveActions: View {
  let library: LibraryModel
  let save: SaveSummary
  @Binding var filing: SaveSummary?
  @Binding var deleting: SaveSummary?
  var onChange: (SaveSummary) -> Void = { _ in }

  var body: some View {
    if save.trashed {
      Button("Restore", systemImage: "arrow.uturn.backward") { apply([.restore]) }
      Button("Delete Permanently…", systemImage: "trash.slash", role: .destructive) { deleting = save }
    } else {
      Button(
        save.favorite ? "Remove From Favorites" : "Add to Favorites",
        systemImage: save.favorite ? "heart.slash" : "heart"
      ) { apply([.favorite(!save.favorite)]) }
      Button("Add to Folder…", systemImage: "folder.badge.plus") { filing = save }
      if let url = URL(string: save.url), url.scheme?.hasPrefix("http") == true {
        ShareLink("Share Link", item: url)
      }
      Divider()
      Button("Move to Trash", systemImage: "trash", role: .destructive) { apply([.trash]) }
    }
  }

  private func apply(_ edits: [SaveEdit]) {
    Task {
      if let updated = await library.edit(save, edits) { onChange(updated) }
    }
  }
}

extension View {
  /// Asks before deleting a Save from every device.
  func deleteForeverDialog(
    library: LibraryModel, save: Binding<SaveSummary?>, onDelete: @escaping () -> Void = {}
  ) -> some View {
    confirmationDialog(
      "Delete \(save.wrappedValue?.title.map { "“\($0)”" } ?? "This Save") Permanently?",
      isPresented: Binding(get: { save.wrappedValue != nil }, set: { if !$0 { save.wrappedValue = nil } }),
      titleVisibility: .visible,
      presenting: save.wrappedValue
    ) { target in
      Button("Delete Permanently", role: .destructive) {
        Task {
          await library.deleteForever(target)
          onDelete()
        }
      }
    } message: { _ in
      Text("It's deleted from every device, with its files. This can't be undone.")
    }
  }
}

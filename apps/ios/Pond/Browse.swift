import PondSync
import SwiftUI

/// Where to look, in the desktop sidebar's order and names: the Library's views, Quick Access,
/// Folders, then the tags and sites the phone adds for browsing.
struct Sidebar: View {
  @Bindable var library: LibraryModel
  @State private var showsTags = true
  @State private var showsSites = false
  @State private var naming: FolderNaming?

  var body: some View {
    List(selection: selection) {
      Section {
        row(.all, "All", "rectangle.stack", library.total)
        row(.unsorted, "Uncategorized", "folder.badge.minus", library.unsortedCount)
        row(.untagged, "Untagged", "tag.slash", library.untaggedCount)
        row(.recentlyAdded, "Recently Added", "calendar.badge.plus", library.recentCount)
        row(.favorites, "Favorites", "heart", library.favoriteCount)
        row(.trash, "Trash", "trash", library.trashCount)
      }
      if !library.quickAccess.isEmpty {
        Section {
          ForEach(library.quickAccess) { folder in
            row(.folder(folder.id), folder.name, "folder", library.folderCounts[folder.id] ?? 0)
          }
        } header: {
          header("Quick Access")
        }
      }
      Section {
        ForEach(LibraryFolder.tree(library.folders), id: \.folder.id) { item in
          row(.folder(item.folder.id), item.folder.name, "folder", library.folderCounts[item.folder.id] ?? 0)
            .padding(.leading, CGFloat(item.depth) * DS.Space.xl)
            .contextMenu {
              Button("Rename…", systemImage: "pencil") { naming = .rename(item.folder) }
              Button("New Folder Inside…", systemImage: "folder.badge.plus") { naming = .create(parent: item.folder) }
            }
        }
      } header: {
        header("Folders") {
          Button("New Folder", systemImage: "plus") { naming = .create(parent: nil) }
            .labelStyle(.iconOnly)
        }
      }
      if !library.tags.isEmpty {
        Section(isExpanded: $showsTags) {
          ForEach(library.tags) { tag in row(.tag(tag.name), tag.name, "tag", tag.count) }
        } header: {
          header("Tags")
        }
      }
      if !library.sites.isEmpty {
        Section(isExpanded: $showsSites) {
          ForEach(library.sites) { site in row(.site(site.name), site.name, "globe", site.count) }
        } header: {
          header("Sites")
        }
      }
    }
    .listStyle(.sidebar)
    .scrollContentBackground(.hidden)
    .background(DS.backgroundPrimary)
    .navigationTitle("Library")
    .refreshable { await library.refresh() }
    .sheet(item: $naming) { naming in
      FolderNameSheet(library: library, naming: naming)
    }
  }

  /// The List's selection drives the grid's scope. A row is always picked on iPad.
  private var selection: Binding<SaveQuery.Scope?> {
    Binding(get: { library.scope }, set: { if let scope = $0 { library.scope = scope } })
  }

  /// A section title in the desktop's style: small, quiet and in title case, with an optional action.
  private func header(_ title: String, @ViewBuilder action: () -> some View = { EmptyView() }) -> some View {
    HStack {
      Text(title)
        .allo(.footnote, weight: DS.Weight.medium)
        .foregroundStyle(DS.foregroundTertiary)
        .textCase(nil)
      Spacer()
      action().tint(DS.foregroundTertiary)
    }
  }

  private func row(_ scope: SaveQuery.Scope, _ title: String, _ symbol: String, _ count: Int) -> some View {
    Label {
      HStack {
        Text(title).lineLimit(1).foregroundStyle(DS.foregroundPrimary)
        Spacer()
        Text(count.formatted()).foregroundStyle(DS.foregroundTertiary).monospacedDigit()
      }
      .allo(.body)
    } icon: {
      Image(systemName: symbol).foregroundStyle(DS.foregroundSecondary)
    }
    .tag(scope)
    .listRowBackground(
      RoundedRectangle(cornerRadius: DS.Radius.md)
        .fill(library.scope == scope ? DS.surfaceSecondary : .clear)
        .padding(.horizontal, DS.Space.md))
    .listRowSeparator(.hidden)
    .accessibilityValue("\(count) Saves")
  }
}

enum FolderNaming: Identifiable {
  case create(parent: LibraryFolder?)
  case rename(LibraryFolder)

  var id: String {
    switch self {
    case .create(let parent): "new-\(parent?.id ?? "")"
    case .rename(let folder): "rename-\(folder.id)"
    }
  }
}

/// Names a new folder, or renames one.
struct FolderNameSheet: View {
  let library: LibraryModel
  let naming: FolderNaming
  var onCreate: (LibraryFolder) -> Void = { _ in }
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var saving = false
  @FocusState private var focused: Bool

  var body: some View {
    NavigationStack {
      Form {
        TextField("Name", text: $name)
          .focused($focused)
          .submitLabel(.done)
          .onSubmit(save)
      }
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel") { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(confirmLabel, action: save)
            .disabled(saving)
        }
      }
      .onAppear {
        if case .rename(let folder) = naming { name = folder.name }
        focused = true
      }
    }
    .presentationDetents([.medium])
  }

  private var title: String {
    switch naming {
    case .create(let parent): parent.map { "New Folder in \($0.name)" } ?? "New Folder"
    case .rename: "Rename Folder"
    }
  }

  private var confirmLabel: String {
    if case .rename = naming { return "Rename" }
    return "Create"
  }

  private func save() {
    let trimmed = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !saving else { return }
    saving = true
    Task {
      switch naming {
      case .create(let parent):
        if let folder = await library.createFolder(name: trimmed, parentId: parent?.id) { onCreate(folder) }
      case .rename(let folder):
        await library.renameFolder(folder, to: trimmed)
      }
      saving = false
      dismiss()
    }
  }
}

/// Picks the folders a Save is in. Each tap files or unfiles it at once.
struct FolderPicker: View {
  let library: LibraryModel
  @State var save: SaveSummary
  var onChange: (SaveSummary) -> Void = { _ in }
  @Environment(\.dismiss) private var dismiss
  @State private var naming: FolderNaming?

  var body: some View {
    NavigationStack {
      List {
        if library.folders.isEmpty {
          Text("This Library has no folders yet.")
            .foregroundStyle(.secondary)
        }
        ForEach(LibraryFolder.tree(library.folders), id: \.folder.id) { item in
          let filed = save.folderIds.contains(item.folder.id)
          Button {
            toggle(item.folder.id)
          } label: {
            HStack {
              Label(item.folder.name, systemImage: "folder")
                .padding(.leading, CGFloat(item.depth) * 16)
              Spacer()
              if filed { Image(systemName: "checkmark").foregroundStyle(.tint) }
            }
          }
          .foregroundStyle(.primary)
          .accessibilityAddTraits(filed ? .isSelected : [])
        }
        Button("New Folder…", systemImage: "folder.badge.plus") { naming = .create(parent: nil) }
      }
      .navigationTitle("Add to Folder")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .confirmationAction) {
          Button("Done") { dismiss() }
        }
      }
      .sheet(item: $naming) { naming in
        FolderNameSheet(library: library, naming: naming) { folder in toggle(folder.id) }
      }
    }
  }

  private func toggle(_ id: String) {
    var ids = save.folderIds
    if let index = ids.firstIndex(of: id) { ids.remove(at: index) } else { ids.append(id) }
    let before = save
    save.folderIds = ids
    Task {
      if let updated = await library.edit(before, [.folders(ids)]) {
        save = updated
        onChange(updated)
      } else {
        save = before
      }
    }
  }
}

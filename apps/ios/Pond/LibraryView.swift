import PhotosUI
import PondSync
import SwiftUI

/// Every Save, newest first, in columns that keep each image's shape.
struct LibraryView: View {
  @Bindable var library: LibraryModel
  @State private var showingSettings = false
  @State private var addingLink = false
  @State private var pickingPhotos = false
  @State private var picked: [PhotosPickerItem] = []
  @State private var sendFailure: String?

  var body: some View {
    NavigationStack {
      content
        .navigationTitle("Library")
        .searchable(text: $library.query, prompt: "Search")
        .refreshable { await library.refresh() }
        .toolbar {
          ToolbarItem(placement: .topBarTrailing) {
            Menu("Add", systemImage: "plus") {
              Button("Save Link…", systemImage: "link") { addingLink = true }
              Button("Save Photos…", systemImage: "photo.on.rectangle") { pickingPhotos = true }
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
        .navigationDestination(for: SaveSummary.self) { save in
          SaveView(library: library, save: save)
        }
        .sheet(isPresented: $showingSettings) {
          SettingsView(library: library)
        }
    }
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

  private var showsPending: Bool { !library.pending.isEmpty || library.sending > 0 }

  @ViewBuilder
  private var content: some View {
    if library.saves.isEmpty && (!library.query.isEmpty || !showsPending) {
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
        ContentUnavailableView(
          "No Saves Yet", systemImage: "tray",
          description: Text("Saves from your computer appear here after it syncs."))
      }
    } else {
      ScrollView {
        if let error = library.error {
          Label(error, systemImage: "exclamationmark.icloud")
            .font(.footnote).foregroundStyle(.secondary).padding(.horizontal)
        }
        if showsPending && library.query.isEmpty {
          PendingSection(pending: library.pending, sending: library.sending)
            .padding(.horizontal, 12)
            .padding(.bottom, 4)
        }
        Masonry(saves: library.saves) { save in
          NavigationLink(value: save) {
            SaveTile(library: library, save: save)
          }
          .buttonStyle(.plain)
          .onAppear { library.loadMore(after: save) }
        }
        .padding(.horizontal, 12)
      }
    }
  }
}

/// Columns filled shortest first, so tiles keep their own aspect ratio without gaps.
private struct Masonry<Tile: View>: View {
  let saves: [SaveSummary]
  @ViewBuilder let tile: (SaveSummary) -> Tile
  @Environment(\.horizontalSizeClass) private var sizeClass

  var body: some View {
    let count = sizeClass == .regular ? 4 : 2
    HStack(alignment: .top, spacing: 10) {
      ForEach(Array(columns(count).enumerated()), id: \.offset) { _, column in
        LazyVStack(spacing: 10) {
          ForEach(column) { save in tile(save) }
        }
      }
    }
  }

  private func columns(_ count: Int) -> [[SaveSummary]] {
    var columns = Array(repeating: [SaveSummary](), count: count)
    var heights = Array(repeating: 0.0, count: count)
    for save in saves {
      let shortest = heights.indices.min { heights[$0] < heights[$1] } ?? 0
      columns[shortest].append(save)
      heights[shortest] += SaveTile.aspect(save) + 0.25
    }
    return columns
  }
}

struct SaveTile: View {
  let library: LibraryModel
  let save: SaveSummary
  @State private var image: UIImage?
  @Environment(\.displayScale) private var scale

  /// Height over width, kept between 0.5 and 2 so a panorama or a long screenshot stays usable.
  static func aspect(_ save: SaveSummary) -> Double {
    let file = save.thumbnail
    let width = file?.width ?? save.width
    let height = file?.height ?? save.height
    guard let width, let height, width > 0, height > 0 else { return save.thumbnail == nil ? 0.6 : 1 }
    return min(2, max(0.5, height / width))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Color.secondary.opacity(0.12)
        .aspectRatio(1 / Self.aspect(save), contentMode: .fit)
        .overlay {
          if let image {
            Image(uiImage: image).resizable().scaledToFill()
          } else if save.thumbnail == nil {
            LinkCard(save: save)
          }
        }
        .clipShape(.rect(cornerRadius: 10))
      Text(save.title ?? save.siteName ?? save.url)
        .font(.footnote)
        .lineLimit(2)
        .foregroundStyle(.primary)
    }
    .accessibilityElement(children: .ignore)
    .accessibilityLabel(save.title ?? save.siteName ?? "Untitled Save")
    .accessibilityAddTraits(.isButton)
    .task(id: save.folder) {
      image = await library.thumbnail(save, maxPixels: 600 * scale / 2)
    }
  }
}

/// What a Save without an image shows: its site and title.
private struct LinkCard: View {
  let save: SaveSummary

  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(save.siteName ?? URL(string: save.url)?.host() ?? "Link")
        .font(.caption).foregroundStyle(.secondary)
      Text(save.title ?? save.url)
        .font(.subheadline.weight(.medium))
        .lineLimit(4)
      Spacer(minLength: 0)
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    .padding(10)
  }
}

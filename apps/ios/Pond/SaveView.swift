import AVKit
import PondSync
import SwiftUI

/// One Save: its image or video, then what it is, with its title, rating, tags, folders and notes editable.
struct SaveView: View {
  let library: LibraryModel
  @State var save: SaveSummary
  @State private var media: Media = .loading
  @State private var title = ""
  @State private var notes = ""
  @State private var newTag = ""
  @State private var filing: SaveSummary?
  @State private var deleting: SaveSummary?
  @State private var viewing = false
  @FocusState private var focus: Field?
  /// Edits run one after another, each built from the Save as the last one left it.
  @State private var queue: Task<Void, Never>?
  @Environment(\.displayScale) private var scale
  @Environment(\.openURL) private var openURL
  @Environment(\.dismiss) private var dismiss

  enum Field { case title, notes, tag }

  enum Media {
    case loading
    case none
    case image(UIImage)
    case video(AVPlayer)
    case failed(String)
  }

  init(library: LibraryModel, save: SaveSummary) {
    self.library = library
    _save = State(initialValue: save)
    /// The fields start with what the Save holds, so leaving one before it refreshes never clears it.
    _title = State(initialValue: save.title ?? "")
    _notes = State(initialValue: save.notes ?? "")
  }

  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 16) {
        if save.trashed { trashBanner }
        mediaView
        VStack(alignment: .leading, spacing: 6) {
          TextField("Title", text: $title, axis: .vertical)
            .font(.title2.weight(.semibold))
            .focused($focus, equals: .title)
            .submitLabel(.done)
            .onSubmit { focus = nil }
          if let byline {
            Text(byline).font(.subheadline).foregroundStyle(.secondary)
          }
        }
        RatingControl(rating: save.rating ?? 0) { rating in apply([.rating(rating)]) }
        if let url = URL(string: save.url), url.scheme?.hasPrefix("http") == true {
          Button("Open Link", systemImage: "safari") { openURL(url) }
            .buttonStyle(.bordered)
        }
        if let summary = save.summary, !summary.isEmpty {
          Text(summary).font(.body)
        }
        tagsSection
        foldersSection
        VStack(alignment: .leading, spacing: 4) {
          Text("Notes").font(.headline)
          TextField("Add Notes", text: $notes, axis: .vertical)
            .lineLimit(3...)
            .focused($focus, equals: .notes)
        }
        if let savedAt = save.savedAt {
          Text("Saved \(savedAt.formatted(date: .abbreviated, time: .shortened))")
            .font(.footnote).foregroundStyle(.secondary)
        }
      }
      .padding()
    }
    .scrollDismissesKeyboard(.interactively)
    .navigationBarTitleDisplayMode(.inline)
    .fullScreenCover(isPresented: $viewing) {
      MediaViewer(library: library, save: save, index: save.media.firstIndex { $0 == save.original } ?? 0)
    }
    .toolbar {
      if !save.trashed {
        ToolbarItem(placement: .topBarTrailing) {
          Button(
            save.favorite ? "Remove From Favorites" : "Add to Favorites",
            systemImage: save.favorite ? "heart.fill" : "heart"
          ) { apply { [.favorite(!$0.favorite)] } }
        }
      }
      if let url = URL(string: save.url), url.scheme?.hasPrefix("http") == true {
        ToolbarItem(placement: .topBarTrailing) {
          ShareLink(item: url)
        }
      }
      ToolbarItem(placement: .topBarTrailing) {
        Menu("More", systemImage: "ellipsis.circle") {
          SaveActions(library: library, save: save, filing: $filing, deleting: $deleting) { updated in
            take(updated)
          }
        }
      }
    }
    .sheet(item: $filing) { save in
      FolderPicker(library: library, save: save) { take($0) }
    }
    .deleteForeverDialog(library: library, save: $deleting) { dismiss() }
    .onChange(of: focus) { old, _ in commit(old) }
    .onDisappear {
      commit(focus)
      Task {
        await queue?.value
        library.reload(sidebar: true)
      }
    }
    .task(id: save.folder) {
      take(await library.current(save))
      await load()
    }
  }

  private var trashBanner: some View {
    HStack {
      Label("In Trash", systemImage: "trash")
        .font(.subheadline.weight(.medium))
      Spacer()
      Button("Restore") { apply([.restore]) }
        .buttonStyle(.borderedProminent)
    }
    .padding(12)
    .background(.quaternary, in: .rect(cornerRadius: 12))
  }

  private var tagsSection: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Tags").font(.headline)
      FlowLayout(spacing: 6) {
        ForEach(save.tags, id: \.self) { tag in
          Button {
            apply { [.tags($0.tags.filter { $0 != tag })] }
          } label: {
            Label(tag, systemImage: "xmark")
              .labelStyle(TrailingIconLabel())
              .font(.footnote)
              .padding(.horizontal, 10)
              .padding(.vertical, 5)
              .background(.quaternary, in: .capsule)
          }
          .buttonStyle(.plain)
          .accessibilityLabel("Remove Tag \(tag)")
        }
      }
      /// Return and commas add the tag. The field is multiline so Return never ends editing, and the next tag can follow at once.
      TextField("Add Tag", text: $newTag, axis: .vertical)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
        .focused($focus, equals: .tag)
        .onChange(of: newTag) { _, typed in splitTags(typed) }
      if focus == .tag, !suggestions.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 6) {
            ForEach(suggestions) { tag in
              Button(tag.name) {
                newTag = tag.name
                addTag()
              }
              .buttonStyle(.bordered)
              .font(.footnote)
            }
          }
        }
      }
    }
  }

  /// Tags already in the Library that start with what's typed, most used first.
  private var suggestions: [Facet] {
    let typed = newTag.trimmingCharacters(in: .whitespaces).lowercased()
    let have = Set(save.tags.map { $0.lowercased() })
    return library.tags.filter { tag in
      !have.contains(tag.name.lowercased()) && (typed.isEmpty || tag.name.lowercased().hasPrefix(typed))
    }.prefix(12).map { $0 }
  }

  private var foldersSection: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Folders").font(.headline)
      FlowLayout(spacing: 6) {
        ForEach(save.folderIds, id: \.self) { id in
          Label(library.folderName(id) ?? "Folder", systemImage: "folder")
            .font(.footnote)
            .padding(.horizontal, 10)
            .padding(.vertical, 5)
            .background(.quaternary, in: .capsule)
        }
        if !save.trashed {
          Button("Add to Folder…", systemImage: "folder.badge.plus") { filing = save }
            .font(.footnote)
            .buttonStyle(.bordered)
        }
      }
    }
  }

  private func addTag() {
    let tag = newTag.trimmingCharacters(in: .whitespacesAndNewlines)
    newTag = ""
    guard !tag.isEmpty else { return }
    apply { [.tags($0.tags + [tag])] }
  }

  /// Adds every tag ended by a Return or a comma, and keeps the part still being typed.
  private func splitTags(_ typed: String) {
    guard typed.contains(where: { $0 == "\n" || $0 == "," }) else { return }
    var parts = typed.split(omittingEmptySubsequences: false) { $0 == "\n" || $0 == "," }.map(String.init)
    let rest = parts.removeLast()
    let tags = parts.map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    newTag = rest
    /// A hardware keyboard's Return can end editing even here: stay in the field for the next tag.
    if typed.contains("\n") { Task { focus = .tag } }
    guard !tags.isEmpty else { return }
    apply { [.tags($0.tags + tags)] }
  }

  /// Writes the field that just lost focus, when it changed.
  private func commit(_ field: Field?) {
    switch field {
    case .title where title.trimmingCharacters(in: .whitespacesAndNewlines) != (save.title ?? ""):
      apply([.title(title)])
    case .notes where notes.trimmingCharacters(in: .whitespacesAndNewlines) != (save.notes ?? ""):
      apply([.notes(notes)])
    case .tag where !newTag.trimmingCharacters(in: .whitespaces).isEmpty:
      addTag()
    default:
      break
    }
  }

  private func apply(_ edits: [SaveEdit]) { apply { _ in edits } }

  private func apply(_ make: @escaping (SaveSummary) -> [SaveEdit]) {
    let previous = queue
    queue = Task {
      await previous?.value
      let target = save
      if let updated = await library.edit(target, make(target), refreshLists: false) {
        take(updated)
        await library.reloadTags()
      } else {
        take(target)
      }
    }
  }

  /// Shows `updated`, without overwriting a field the person is typing in.
  private func take(_ updated: SaveSummary) {
    save = updated
    if focus != .title { title = updated.title ?? "" }
    if focus != .notes { notes = updated.notes ?? "" }
  }

  private var byline: String? {
    let parts = [save.siteName, save.author].compactMap { $0 }.filter { !$0.isEmpty }
    return parts.isEmpty ? nil : parts.joined(separator: " · ")
  }

  @ViewBuilder
  private var mediaView: some View {
    switch media {
    case .loading:
      /// The grid's image stands in while the full one loads, so the Save opens at once.
      if let placeholder = library.thumbnails.cached(save, pixels: 1600)?.image {
        Image(uiImage: placeholder)
          .resizable()
          .scaledToFit()
          .clipShape(.rect(cornerRadius: 12))
          .accessibilityLabel(save.title ?? "Image")
      } else {
        ProgressView("Downloading")
          .frame(maxWidth: .infinity, minHeight: 240)
      }
    case .none:
      EmptyView()
    case .image(let image):
      Button { viewing = true } label: {
        Image(uiImage: image)
          .resizable()
          .scaledToFit()
          .clipShape(.rect(cornerRadius: 12))
          .overlay(alignment: .topTrailing) {
            if save.media.count > 1 {
              Label("\(save.media.count)", systemImage: "square.on.square")
                .font(.footnote.weight(.semibold))
                .padding(.horizontal, 8).padding(.vertical, 4)
                .background(.ultraThinMaterial, in: .capsule)
                .padding(8)
            }
          }
      }
      .buttonStyle(.plain)
      .accessibilityLabel(save.title ?? "Image")
      .accessibilityHint(save.media.count > 1 ? "Shows all \(save.media.count) images and videos" : "Shows it full screen")
    case .video(let player):
      VideoPlayer(player: player)
        .aspectRatio(
          (save.original?.width ?? 16) / max(1, save.original?.height ?? 9), contentMode: .fit
        )
        .clipShape(.rect(cornerRadius: 12))
    case .failed(let message):
      Label(message, systemImage: "exclamationmark.triangle")
        .foregroundStyle(.secondary)
        .frame(maxWidth: .infinity, minHeight: 120)
    }
  }

  private func load() async {
    guard let file = save.original else {
      media = .none
      return
    }
    let isVideo = SaveSummary.isVideo(file)
    let isImage = SaveSummary.isImage(file)
    guard isVideo || isImage else {
      media = .none
      return
    }
    do {
      let url = try await library.fileURL(save, file)
      if isVideo {
        media = .video(AVPlayer(url: url))
      } else {
        let pixels = 1600 * scale / 2
        let image = await Task.detached { LibraryModel.downsample(url, maxPixels: pixels) }.value
        media = image.map { .image($0) } ?? .failed("Couldn't show this image.")
        if let image { await library.recognizeText(in: save, image: image) }
      }
    } catch {
      media = .failed("Couldn't download this file. Pull to refresh the Library and try again.")
    }
  }
}

/// Five stars. Tapping the current rating clears it.
struct RatingControl: View {
  let rating: Int
  let onRate: (Int) -> Void

  var body: some View {
    HStack(spacing: 4) {
      ForEach(1...5, id: \.self) { value in
        Button {
          onRate(value == rating ? 0 : value)
        } label: {
          Image(systemName: value <= rating ? "star.fill" : "star")
            .font(.title3)
            .foregroundStyle(value <= rating ? .yellow : .secondary)
        }
        .buttonStyle(.plain)
        .accessibilityHidden(true)
      }
    }
    .accessibilityElement()
    .accessibilityLabel("Rating")
    .accessibilityValue(rating == 0 ? "None" : "\(rating) of 5")
    .accessibilityAdjustableAction { direction in
      switch direction {
      case .increment: onRate(min(5, rating + 1))
      case .decrement: onRate(max(0, rating - 1))
      @unknown default: break
      }
    }
  }
}

/// The icon after the title, as on a removable tag.
private struct TrailingIconLabel: LabelStyle {
  func makeBody(configuration: Configuration) -> some View {
    HStack(spacing: 4) {
      configuration.title
      configuration.icon.imageScale(.small).foregroundStyle(.secondary)
    }
  }
}

/// Lays children out in rows, wrapping to the next row when one is full.
struct FlowLayout: Layout {
  var spacing: CGFloat = 8

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    let rows = rows(width: proposal.width ?? .infinity, subviews: subviews)
    let height = rows.reduce(0) { $0 + $1.height } + spacing * CGFloat(max(0, rows.count - 1))
    let width = rows.map(\.width).max() ?? 0
    return CGSize(width: proposal.width ?? width, height: height)
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    var y = bounds.minY
    for row in rows(width: bounds.width, subviews: subviews) {
      var x = bounds.minX
      for index in row.indices {
        let size = subviews[index].sizeThatFits(.unspecified)
        subviews[index].place(at: CGPoint(x: x, y: y), proposal: ProposedViewSize(size))
        x += size.width + spacing
      }
      y += row.height + spacing
    }
  }

  private func rows(width: CGFloat, subviews: Subviews) -> [(indices: [Int], width: CGFloat, height: CGFloat)] {
    var rows: [(indices: [Int], width: CGFloat, height: CGFloat)] = []
    var current: [Int] = []
    var x: CGFloat = 0
    var height: CGFloat = 0
    for index in subviews.indices {
      let size = subviews[index].sizeThatFits(.unspecified)
      if !current.isEmpty, x + spacing + size.width > width {
        rows.append((current, x, height))
        current = []
        x = 0
        height = 0
      }
      x += (current.isEmpty ? 0 : spacing) + size.width
      height = max(height, size.height)
      current.append(index)
    }
    if !current.isEmpty { rows.append((current, x, height)) }
    return rows
  }
}

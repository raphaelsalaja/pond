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
      VStack(alignment: .leading, spacing: DS.Space.xl) {
        if save.trashed { trashBanner }
        mediaView
        TextField("Title", text: $title, axis: .vertical)
          .allo(.headline)
          .foregroundStyle(DS.foregroundPrimary)
          .multilineTextAlignment(.center)
          .frame(maxWidth: .infinity)
          .focused($focus, equals: .title)
          .submitLabel(.done)
          .onSubmit { focus = nil }
        if let summary = save.summary, !summary.isEmpty {
          Text(summary).allo(.subheadline).foregroundStyle(DS.foregroundSecondary)
        }
        InspectorSection("Note") {
          TextField("Add a note", text: $notes, axis: .vertical)
            .allo(.body)
            .lineLimit(3...)
            .focused($focus, equals: .notes)
            .padding(DS.Space.lg)
            .overlay(RoundedRectangle(cornerRadius: DS.Radius.md).strokeBorder(DS.borderSubtle))
        }
        foldersSection
        tagsSection
        sourceSection
        InspectorSection("Metadata") {
          InspectorCard {
            InspectorRow("Rating") {
              RatingControl(rating: save.rating ?? 0) { rating in apply([.rating(rating)]) }
            }
            if let type = save.typeLabel { InspectorRow("Type", value: type) }
            if let width = save.original?.width ?? save.width, let height = save.original?.height ?? save.height,
              width > 0, height > 0
            {
              InspectorRow("Dimensions", value: "\(Int(width)) \u{00D7} \(Int(height))")
            }
            if let size = save.original?.size, size > 0 { InspectorRow("Size", value: SaveFormat.size(size)) }
            InspectorRow("ID", value: save.saveId)
          }
        }
        if let savedAt = save.savedAt {
          InspectorSection("Dates") {
            InspectorCard {
              InspectorRow("Saved", value: SaveFormat.date(savedAt))
              if let deletedAt = save.deletedAt { InspectorRow("Trashed", value: SaveFormat.date(deletedAt)) }
            }
          }
        }
      }
      .padding(DS.Space.xl)
    }
    .background(DS.backgroundPrimary)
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
            .tint(save.favorite ? DS.danger : DS.foregroundPrimary)
        }
      }
      if let url = URL(string: save.url), url.scheme?.hasPrefix("http") == true {
        ToolbarItem(placement: .topBarTrailing) {
          ShareLink(item: url).tint(DS.foregroundPrimary)
        }
      }
      ToolbarItem(placement: .topBarTrailing) {
        Menu("More", systemImage: "ellipsis.circle") {
          SaveActions(library: library, save: save, filing: $filing, deleting: $deleting) { updated in
            take(updated)
          }
        }
        .tint(DS.foregroundPrimary)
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
        .allo(.subheadline, weight: DS.Weight.medium)
        .foregroundStyle(DS.foregroundSecondary)
      Spacer()
      Button("Restore") { apply([.restore]) }
        .buttonStyle(.borderedProminent)
    }
    .padding(DS.Space.lg)
    .background(DS.surfacePrimary, in: .rect(cornerRadius: DS.Radius.md))
  }

  private var tagsSection: some View {
    InspectorSection("Tags") {
      VStack(alignment: .leading, spacing: DS.Space.md) {
        if !save.tags.isEmpty {
          FlowLayout(spacing: DS.Space.sm) {
            ForEach(save.tags, id: \.self) { tag in
              Chip(tag, systemImage: nil, removeLabel: "Remove Tag \(tag)") {
                apply { [.tags($0.tags.filter { $0 != tag })] }
              }
            }
          }
        }
        /// Return and commas add the tag. The field is multiline so Return never ends editing, and the next tag can follow at once.
        TextField("Add Tag", text: $newTag, axis: .vertical)
          .allo(.body)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .focused($focus, equals: .tag)
          .onChange(of: newTag) { _, typed in splitTags(typed) }
          .padding(DS.Space.lg)
          .overlay(
            RoundedRectangle(cornerRadius: DS.Radius.md)
              .strokeBorder(DS.borderSubtle, style: StrokeStyle(lineWidth: 1, dash: save.tags.isEmpty ? [4, 3] : [])))
        if focus == .tag, !suggestions.isEmpty {
          ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: DS.Space.sm) {
              ForEach(suggestions) { tag in
                Button(tag.name) {
                  newTag = tag.name
                  addTag()
                }
                .buttonStyle(.bordered)
                .allo(.footnote)
              }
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
    InspectorSection("Folders") {
      if save.folderIds.isEmpty {
        Text("Not in Any Folder")
          .allo(.footnote)
          .foregroundStyle(DS.foregroundTertiary)
      } else {
        FlowLayout(spacing: DS.Space.sm) {
          ForEach(save.folderIds, id: \.self) { id in
            let name = library.folderName(id) ?? "Folder"
            Chip(name, systemImage: "folder", removeLabel: save.trashed ? nil : "Remove From \(name)") {
              apply { [.folders($0.folderIds.filter { $0 != id })] }
            }
          }
        }
      }
    } action: {
      if !save.trashed {
        Button("Add to Folder…", systemImage: "plus") { filing = save }
          .labelStyle(.iconOnly)
      }
    }
  }

  /// Where the Save came from, as the desktop's Source card: its site, author and link.
  @ViewBuilder
  private var sourceSection: some View {
    let link = URL(string: save.url).flatMap { $0.scheme?.hasPrefix("http") == true ? $0 : nil }
    if save.siteName != nil || save.author != nil || link != nil {
      InspectorSection("Source") {
        InspectorCard {
          if let site = save.siteName, !site.isEmpty { InspectorRow("Site", value: site) }
          if let author = save.author, !author.isEmpty { InspectorRow("Author", value: author) }
          if let link {
            InspectorRow("Link") {
              Button(link.host() ?? save.url) { openURL(link) }
                .allo(.subheadline)
                .lineLimit(1)
                .truncationMode(.middle)
            }
          }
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

  @ViewBuilder
  private var mediaView: some View {
    switch media {
    case .loading:
      /// The grid's image stands in while the full one loads, so the Save opens at once.
      if let placeholder = library.thumbnails.cached(save, pixels: 1600)?.image {
        Image(uiImage: placeholder)
          .resizable()
          .scaledToFit()
          .clipShape(.rect(cornerRadius: DS.Radius.xs))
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
          .clipShape(.rect(cornerRadius: DS.Radius.xs))
          .overlay(alignment: .topTrailing) {
            HStack(spacing: DS.Space.xs) {
              if save.media.count > 1 {
                Label("\(save.media.count)", systemImage: "square.on.square")
                  .allo(.caption1, weight: DS.Weight.semibold)
                  .padding(.horizontal, DS.Space.sm).frame(height: 18)
                  .background(.ultraThinMaterial, in: .rect(cornerRadius: DS.Radius.xs))
              }
              if let type = save.typeLabel {
                Text(type)
                  .font(.system(size: 10, weight: .bold, design: .monospaced))
                  .foregroundStyle(DS.backgroundTertiary)
                  .padding(.horizontal, DS.Space.sm).frame(height: 18)
                  .background(DS.foregroundSecondary)
                  .accessibilityHidden(true)
              }
            }
            .padding(DS.Space.sm)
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
        .clipShape(.rect(cornerRadius: DS.Radius.xs))
    case .failed(let message):
      Label(message, systemImage: "exclamationmark.triangle")
        .allo(.subheadline)
        .foregroundStyle(DS.foregroundTertiary)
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
    HStack(spacing: DS.Space.xs) {
      ForEach(1...5, id: \.self) { value in
        Button {
          onRate(value == rating ? 0 : value)
        } label: {
          Image(systemName: value <= rating ? "star.fill" : "star")
            .imageScale(.medium)
            .foregroundStyle(value <= rating ? DS.gold : DS.foregroundTertiary)
            .frame(minWidth: 28, minHeight: 28)
            .contentShape(.rect)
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

/// A titled group in the Save screen, as the desktop inspector's: a quiet heading, an optional
/// action at its end, then the content.
struct InspectorSection<Content: View, Action: View>: View {
  let title: String
  @ViewBuilder let content: Content
  @ViewBuilder let action: Action

  init(_ title: String, @ViewBuilder content: () -> Content, @ViewBuilder action: () -> Action = { EmptyView() }) {
    self.title = title
    self.content = content()
    self.action = action()
  }

  var body: some View {
    VStack(alignment: .leading, spacing: DS.Space.md) {
      HStack {
        Text(title)
          .allo(.subheadline, weight: DS.Weight.medium)
          .foregroundStyle(DS.foregroundSecondary)
          .accessibilityAddTraits(.isHeader)
        Spacer()
        action.tint(DS.foregroundTertiary)
      }
      content
    }
  }
}

/// Rows of facts in a bordered box, as the desktop's Source and Metadata cards.
struct InspectorCard<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    VStack(spacing: DS.Space.md) { content }
      .padding(DS.Space.lg)
      .overlay(RoundedRectangle(cornerRadius: DS.Radius.md).strokeBorder(DS.borderSubtle))
  }
}

/// A label and its value on one line in an `InspectorCard`.
struct InspectorRow<Value: View>: View {
  let label: String
  @ViewBuilder let value: Value

  init(_ label: String, @ViewBuilder value: () -> Value) {
    self.label = label
    self.value = value()
  }

  var body: some View {
    HStack(spacing: DS.Space.lg) {
      Text(label).foregroundStyle(DS.foregroundTertiary)
      Spacer(minLength: DS.Space.lg)
      value
    }
    .allo(.subheadline)
    .frame(minHeight: 28)
  }
}

extension InspectorRow where Value == AnyView {
  init(_ label: String, value: String) {
    self.init(label) {
      AnyView(
        Text(value)
          .foregroundStyle(DS.foregroundPrimary)
          .lineLimit(1)
          .truncationMode(.middle)
          .textSelection(.enabled))
    }
  }
}

/// A folder or tag on a Save, with an × that takes it off when `removeLabel` is set.
struct Chip: View {
  let title: String
  let systemImage: String?
  let removeLabel: String?
  let remove: () -> Void

  init(_ title: String, systemImage: String?, removeLabel: String?, remove: @escaping () -> Void) {
    self.title = title
    self.systemImage = systemImage
    self.removeLabel = removeLabel
    self.remove = remove
  }

  var body: some View {
    HStack(spacing: DS.Space.xs) {
      if let systemImage { Image(systemName: systemImage).imageScale(.small).foregroundStyle(DS.foregroundTertiary) }
      Text(title).foregroundStyle(DS.foregroundPrimary).lineLimit(1)
      if let removeLabel {
        Button(action: remove) {
          Image(systemName: "xmark")
            .imageScale(.small)
            .foregroundStyle(DS.foregroundTertiary)
            .frame(minWidth: 24, minHeight: 24)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(removeLabel)
      }
    }
    .allo(.footnote, weight: DS.Weight.medium)
    .padding(.leading, DS.Space.md)
    .padding(.trailing, removeLabel == nil ? DS.Space.md : DS.Space.xxs)
    .frame(minHeight: 28)
    .background(DS.surfaceSecondary, in: .rect(cornerRadius: DS.Radius.sm))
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

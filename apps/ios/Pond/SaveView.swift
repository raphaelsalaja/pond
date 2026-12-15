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
      VStack(alignment: .leading, spacing: 20) {
        if save.trashed { trashBanner }
        mediaView
        VStack(alignment: .leading, spacing: 6) {
          TextField("Title", text: $title, axis: .vertical)
            .font(.title2.bold())
            .focused($focus, equals: .title)
            .submitLabel(.done)
            .onSubmit { focus = nil }
          if let summary = save.summary, !summary.isEmpty {
            Text(summary).font(.subheadline).foregroundStyle(.secondary)
          }
        }
        properties
        TextField("Add a note", text: $notes, axis: .vertical)
          .lineLimit(2...)
          .focused($focus, equals: .notes)
        details
      }
      .padding(.horizontal, 16)
      .padding(.bottom, 32)
    }
    .scrollDismissesKeyboard(.interactively)
    .safeAreaInset(edge: .bottom) {
      if !save.trashed && focus == nil { actionBar }
    }
    .sensoryFeedback(.selection, trigger: save.rating)
    .sensoryFeedback(.impact(weight: .light), trigger: save.favorite)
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
      ToolbarItem(placement: .topBarTrailing) {
        Menu("More", systemImage: "ellipsis") {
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
        .font(.subheadline.weight(.medium))
        .foregroundStyle(.secondary)
      Spacer()
      Button("Restore") { apply([.restore]) }
        .buttonStyle(.borderedProminent)
        .buttonBorderShape(.capsule)
    }
    .padding(.leading, 16)
    .padding([.vertical, .trailing], 10)
    .background(Color(.secondarySystemBackground), in: .rect(cornerRadius: 16))
  }

  /// The Save's rating, folders and tags as a row of pills, the way Linear shows an issue's properties.
  /// Each pill opens a menu to change or take it off.
  private var properties: some View {
    VStack(alignment: .leading, spacing: 10) {
      FlowLayout(spacing: 8) {
        ratingPill
        ForEach(save.folderIds, id: \.self) { id in
          let name = library.folderName(id) ?? "Folder"
          if save.trashed {
            Pill(name, systemImage: "folder")
          } else {
            Menu {
              Button("Remove From \(name)", systemImage: "folder.badge.minus", role: .destructive) {
                apply { [.folders($0.folderIds.filter { $0 != id })] }
              }
            } label: {
              Pill(name, systemImage: "folder")
            }
          }
        }
        if !save.trashed {
          Button { filing = save } label: {
            Pill(save.folderIds.isEmpty ? "Add to Folder" : nil, systemImage: "folder.badge.plus")
          }
          .accessibilityLabel("Add to Folder")
        }
        ForEach(save.tags, id: \.self) { tag in
          Menu {
            Button("Remove Tag", systemImage: "tag.slash", role: .destructive) {
              apply { [.tags($0.tags.filter { $0 != tag })] }
            }
          } label: {
            Pill(tag, systemImage: "number")
          }
        }
      }
      .buttonStyle(.plain)
      tagField
    }
  }

  private var ratingPill: some View {
    let rating = save.rating ?? 0
    return Menu {
      Picker("Rating", selection: Binding(get: { rating }, set: { apply([.rating($0)]) })) {
        ForEach((1...5).reversed(), id: \.self) { value in
          Text(value == 1 ? "1 Star" : "\(value) Stars").tag(value)
        }
        Text("None").tag(0)
      }
    } label: {
      Pill(
        rating == 0 ? "Rate" : "\(rating)", systemImage: rating == 0 ? "star" : "star.fill",
        tint: rating == 0 ? .secondary : DS.gold)
    }
    .accessibilityLabel("Rating")
    .accessibilityValue(rating == 0 ? "None" : "\(rating) of 5")
  }

  /// Return and commas add the tag. The field is multiline so Return never ends editing, and the next tag can follow at once.
  private var tagField: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 8) {
        Image(systemName: "number").foregroundStyle(.tertiary).accessibilityHidden(true)
        TextField("Add Tag", text: $newTag, axis: .vertical)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .focused($focus, equals: .tag)
          .onChange(of: newTag) { _, typed in splitTags(typed) }
      }
      .font(.subheadline)
      if focus == .tag, !suggestions.isEmpty {
        ScrollView(.horizontal, showsIndicators: false) {
          HStack(spacing: 8) {
            ForEach(suggestions) { tag in
              Button {
                newTag = tag.name
                addTag()
              } label: {
                Pill(tag.name, systemImage: "plus")
              }
              .buttonStyle(.plain)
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

  /// What the Save is and where it came from, as one grouped card.
  private var details: some View {
    let link = URL(string: save.url).flatMap { $0.scheme?.hasPrefix("http") == true ? $0 : nil }
    let width = save.original?.width ?? save.width
    let height = save.original?.height ?? save.height
    return DetailsCard {
      if let site = save.siteName, !site.isEmpty { DetailRow("Site", value: site) }
      if let author = save.author, !author.isEmpty { DetailRow("Author", value: author) }
      if let link {
        DetailRow("Link") {
          Button(link.host() ?? save.url) { openURL(link) }
            .lineLimit(1)
            .truncationMode(.middle)
        }
      }
      if let type = save.typeLabel { DetailRow("Type", value: type) }
      if let width, let height, width > 0, height > 0 {
        DetailRow("Dimensions", value: "\(Int(width)) \u{00D7} \(Int(height))")
      }
      if let size = save.original?.size, size > 0 { DetailRow("Size", value: SaveFormat.size(size)) }
      if let savedAt = save.savedAt { DetailRow("Saved", value: SaveFormat.date(savedAt)) }
      if let deletedAt = save.deletedAt { DetailRow("Trashed", value: SaveFormat.date(deletedAt)) }
      DetailRow("ID", value: save.saveId)
    }
  }

  /// The Save's main actions as two wide capsules along the bottom, as Family puts Swap and Send.
  @ViewBuilder
  private var actionBar: some View {
    let link = URL(string: save.url).flatMap { $0.scheme?.hasPrefix("http") == true ? $0 : nil }
    let viewable = !save.media.isEmpty
    if link != nil || viewable {
      HStack(spacing: 12) {
        if let link {
          Button { openURL(link) } label: {
            Label("Open Link", systemImage: "safari").frame(maxWidth: .infinity)
          }
          .buttonStyle(.borderedProminent)
          .tint(DS.foregroundPrimary)
          .foregroundStyle(Color(.systemBackground))
          ShareLink(item: link) {
            Label("Share", systemImage: "square.and.arrow.up").frame(maxWidth: .infinity)
          }
          .buttonStyle(.borderedProminent)
          .tint(Color(.secondarySystemBackground))
          .foregroundStyle(.primary)
        } else {
          Button { viewing = true } label: {
            Label("View Full Screen", systemImage: "arrow.up.left.and.arrow.down.right")
              .frame(maxWidth: .infinity)
          }
          .buttonStyle(.borderedProminent)
          .tint(DS.foregroundPrimary)
          .foregroundStyle(Color(.systemBackground))
        }
      }
      .font(.body.weight(.semibold))
      .buttonBorderShape(.capsule)
      .controlSize(.large)
      .padding(.horizontal, 16)
      .padding(.top, 12)
      .padding(.bottom, 8)
      .background {
        LinearGradient(
          colors: [Color(.systemBackground).opacity(0), Color(.systemBackground)],
          startPoint: .top, endPoint: .init(x: 0.5, y: 0.35)
        )
        .ignoresSafeArea()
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
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 8).frame(height: 24)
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
        .font(.subheadline)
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

/// A property of a Save in a capsule: its symbol, then its value.
struct Pill: View {
  let title: String?
  let systemImage: String
  var tint: Color = .secondary

  init(_ title: String?, systemImage: String, tint: Color = .secondary) {
    self.title = title
    self.systemImage = systemImage
    self.tint = tint
  }

  var body: some View {
    HStack(spacing: 5) {
      Image(systemName: systemImage).foregroundStyle(tint)
      if let title { Text(title).lineLimit(1) }
    }
    .font(.subheadline)
    .foregroundStyle(.primary)
    .padding(.horizontal, title == nil ? 9 : 11)
    .frame(minHeight: 32)
    .background(Color(.tertiarySystemFill), in: .capsule)
    .contentShape(.capsule)
  }
}

/// Rows of facts under a heading, label on the left and value on the right, as Family and Aave
/// list an asset's details.
struct DetailsCard<Content: View>: View {
  @ViewBuilder let content: Content

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text("Details")
        .font(.footnote.weight(.medium))
        .foregroundStyle(.secondary)
        .accessibilityAddTraits(.isHeader)
      VStack(spacing: 0) { content }
    }
  }
}

/// A label and its value on one line of a `DetailsCard`.
struct DetailRow<Value: View>: View {
  let label: String
  @ViewBuilder let value: Value

  init(_ label: String, @ViewBuilder value: () -> Value) {
    self.label = label
    self.value = value()
  }

  var body: some View {
    HStack(spacing: 16) {
      Text(label).foregroundStyle(.secondary)
      Spacer(minLength: 16)
      value
    }
    .font(.subheadline)
    .frame(minHeight: 36)
  }
}

extension DetailRow where Value == AnyView {
  init(_ label: String, value: String) {
    self.init(label) {
      AnyView(
        Text(value)
          .lineLimit(1)
          .truncationMode(.middle)
          .textSelection(.enabled))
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

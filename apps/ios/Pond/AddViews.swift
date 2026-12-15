import PhotosUI
import PondSync
import SwiftUI
import UniformTypeIdentifiers

/// Asks for a link and sends it for a computer to capture.
struct AddLinkView: View {
  let library: LibraryModel
  @Environment(\.dismiss) private var dismiss
  @State private var text = ""
  @State private var failure: String?
  @State private var sending = false
  @FocusState private var focused: Bool

  var body: some View {
    NavigationStack {
      Form {
        Section {
          TextField("Link", text: $text, prompt: Text(verbatim: "https://example.com"))
            .keyboardType(.URL)
            .textContentType(.URL)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.send)
            .focused($focused)
            .onSubmit(send)
            .onChange(of: text) { failure = nil }
        } footer: {
          if let failure {
            Text(failure).foregroundStyle(DS.dangerForeground)
          } else {
            Text("Your computer saves it the next time Pond syncs.")
          }
        }
      }
      .navigationTitle("Save Link")
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button("Cancel", systemImage: "xmark") { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          if sending {
            ProgressView()
          } else {
            Button("Save", action: send)
          }
        }
      }
      .onAppear { focused = true }
    }
    .presentationDetents([.medium])
  }

  private func send() {
    guard !sending else { return }
    guard let url = Self.link(from: text) else {
      failure = text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        ? "Enter a link." : "Enter a link like https://example.com."
      focused = true
      return
    }
    sending = true
    Task {
      defer { sending = false }
      do throws(SendFailure) {
        try await library.saveLink(url)
        dismiss()
      } catch {
        failure = error.message
      }
    }
  }

  /// A web link from what was typed or pasted, adding `https://` when the scheme is left off.
  static func link(from text: String) -> URL? {
    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty, !trimmed.contains(" ") else { return nil }
    let withScheme = trimmed.contains("://") ? trimmed : "https://\(trimmed)"
    guard let url = URL(string: withScheme), let scheme = url.scheme?.lowercased(),
      scheme == "http" || scheme == "https", let host = url.host(), host.contains(".")
    else { return nil }
    return url
  }
}

/// A photo or video from the picker, copied out under its own name so the Save keeps it.
struct PickedMedia: Transferable {
  let url: URL

  static var transferRepresentation: some TransferRepresentation {
    FileRepresentation(importedContentType: .movie) { try PickedMedia(copying: $0.file) }
    FileRepresentation(importedContentType: .image) { try PickedMedia(copying: $0.file) }
  }

  init(copying file: URL) throws {
    let folder = FileManager.default.temporaryDirectory.appending(path: "picked-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    url = folder.appending(path: file.lastPathComponent)
    try FileManager.default.copyItem(at: file, to: url)
  }
}

/// Links and photos a computer hasn't turned into Saves yet.
struct PendingSection: View {
  let pending: [PendingRequest]
  let sending: Int
  /// The newest few, so a long queue never pushes the Library off screen.
  static let shown = 3

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(sending > 0 ? "Sending" : "Waiting for Your Computer")
        .font(.subheadline.weight(.semibold))
      ForEach(pending.prefix(Self.shown)) { item in
        Label(Self.title(item.request), systemImage: Self.symbol(item.request))
          .font(.subheadline)
          .lineLimit(1)
          .foregroundStyle(.secondary)
      }
      if pending.count > Self.shown {
        Text("\(pending.count - Self.shown) more")
          .font(.subheadline)
          .foregroundStyle(.secondary)
      }
      Text("Pond on your computer saves these the next time it syncs.")
        .font(.footnote)
        .foregroundStyle(.secondary)
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(12)
    .background(.quaternary.opacity(0.5), in: .rect(cornerRadius: 12))
    .accessibilityElement(children: .combine)
  }

  static func title(_ request: SaveRequest) -> String {
    switch request.kind {
    case .link:
      guard let url = request.url.flatMap(URL.init(string:)) else { return "Link" }
      return (url.host() ?? url.absoluteString) + url.path()
    case .files:
      return request.files?.first ?? "File"
    }
  }

  static func symbol(_ request: SaveRequest) -> String {
    guard request.kind == .files, let name = request.files?.first else { return "link" }
    let type = UTType(filenameExtension: (name as NSString).pathExtension)
    if type?.conforms(to: .movie) == true { return "video" }
    if type?.conforms(to: .image) == true { return "photo" }
    return "doc"
  }
}

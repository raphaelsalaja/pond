import PondSync
import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The share sheet's Pond: sends the shared link, photos or videos for a computer to save.
final class ShareViewController: UIViewController {
  private let model = ShareModel()

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .clear
    let host = UIHostingController(rootView: ShareCard(model: model) { [weak self] in self?.finish() })
    host.view.backgroundColor = .clear
    addChild(host)
    host.view.frame = view.bounds
    host.view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
    view.addSubview(host.view)
    host.didMove(toParent: self)
    let items = extensionContext?.inputItems.compactMap { $0 as? NSExtensionItem } ?? []
    Task { await model.send(items) }
  }

  private func finish() {
    extensionContext?.completeRequest(returningItems: nil)
  }
}

@Observable @MainActor
final class ShareModel {
  enum Phase: Equatable {
    case sending
    case sent
    /// Saved on this iPhone, to go up the next time Pond opens.
    case queued
    case failed(String)
  }

  var phase = Phase.sending

  func send(_ items: [NSExtensionItem]) async {
    let shared = await Shared.load(items)
    guard shared.link != nil || !shared.files.isEmpty else {
      phase = .failed("Pond can save links, photos and videos.")
      return
    }
    guard let saved = Keychain.load() else {
      /// A Library folder is opened by the app, so the app writes the request on its next refresh.
      guard FolderLink.load() != nil else {
        phase = .failed("Open Pond and connect your Library first.")
        return
      }
      queue(shared)
      return
    }
    do {
      let library = try SyncedLibrary(
        remote: S3Store(settings: saved.bucket), keys: LibraryKeys(libraryKey: saved.libraryKey),
        manifest: saved.manifest,
        database: AppGroup.container.appending(path: "Share/\(saved.manifest.libraryId).db"),
        deviceName: UIDevice.current.name)
      if let link = shared.link {
        try await library.requestLink(link, deviceName: UIDevice.current.name)
      }
      for file in shared.files {
        try await library.requestFiles([file], deviceName: UIDevice.current.name)
      }
      phase = .sent
    } catch {
      /// Offline or the bucket didn't answer: keep it for the app to send.
      queue(shared)
      return
    }
    for file in shared.files { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
  }

  /// Leaves what was shared in the outbox for the app to send.
  private func queue(_ shared: Shared) {
    do {
      if let link = shared.link { try Outbox.add(link: link) }
      for file in shared.files { try Outbox.add(files: [file]) }
      phase = .queued
    } catch {
      phase = .failed("Couldn't save this. Try again.")
    }
    for file in shared.files { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
  }
}

/// A shared link, or copies of shared files under their own names.
private struct Shared {
  var link: URL?
  var files: [URL] = []

  @MainActor static func load(_ items: [NSExtensionItem]) async -> Shared {
    var shared = Shared()
    for provider in items.flatMap({ $0.attachments ?? [] }) {
      if let type = [UTType.movie, .image].first(where: { provider.hasItemConformingToTypeIdentifier($0.identifier) }),
        let file = await copy(provider, type)
      {
        shared.files.append(file)
      } else if shared.link == nil, provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
        let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL,
        !url.isFileURL
      {
        shared.link = url
      }
    }
    /// A page shared with its screenshot is a link, not a photo.
    if shared.link != nil { shared.files.removeAll() }
    return shared
  }

  @MainActor private static func copy(_ provider: NSItemProvider, _ type: UTType) async -> URL? {
    let suggested = provider.suggestedName
    return await withCheckedContinuation { done in
      _ = provider.loadFileRepresentation(for: type, openInPlace: false) { file, _, _ in
        guard let file else { return done.resume(returning: nil) }
        let folder = FileManager.default.temporaryDirectory.appending(path: "share-\(UUID().uuidString)")
        let name = suggested.map { "\($0).\(file.pathExtension)" } ?? file.lastPathComponent
        let target = folder.appending(path: name)
        do {
          try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
          try FileManager.default.copyItem(at: file, to: target)
          done.resume(returning: target)
        } catch {
          done.resume(returning: nil)
        }
      }
    }
  }
}

private struct ShareCard: View {
  let model: ShareModel
  let done: () -> Void

  var body: some View {
    VStack(spacing: 12) {
      switch model.phase {
      case .sending:
        ProgressView()
        Text("Sending to Pond").font(.headline)
      case .sent:
        Image(systemName: "checkmark.circle.fill").font(.largeTitle).foregroundStyle(.tint)
        Text("Sent to Pond").font(.headline)
        Text("Your computer saves it the next time Pond syncs.")
          .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
      case .queued:
        Image(systemName: "tray.and.arrow.up.fill").font(.largeTitle).foregroundStyle(.tint)
        Text("Waiting to Send").font(.headline)
        Text("Pond sends it the next time you open the app.")
          .font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
      case .failed(let message):
        Image(systemName: "exclamationmark.circle.fill").font(.largeTitle).foregroundStyle(.secondary)
        Text("Couldn't Save").font(.headline)
        Text(message).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
      }
      if model.phase != .sending {
        Button("Done", action: done).buttonStyle(.borderedProminent).padding(.top, 4)
      }
    }
    .padding(24)
    .frame(maxWidth: 320)
    .background(.regularMaterial, in: .rect(cornerRadius: 20))
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(Color.black.opacity(0.2))
    .task(id: model.phase) {
      guard model.phase == .sent else { return }
      try? await Task.sleep(for: .seconds(1.2))
      done()
    }
  }
}

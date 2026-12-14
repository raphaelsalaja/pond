import Foundation
import Observation
import PondSync

/// Whether this iPhone has a Library, and the Library it has.
@Observable @MainActor
final class AppModel {
  enum Phase {
    case starting
    case connect
    case library(LibraryModel)
  }

  private(set) var phase: Phase = .starting
  /// Opening the Library a scanned code names.
  private(set) var pairing = false
  /// Why the last code didn't open a Library. Cleared by the next scan.
  var pairingFailure: ConnectFailure?
  /// A code opened before the app had started, such as from the Camera app on a cold launch.
  private var waitingLink: String?

  func start() {
    guard case .starting = phase else { return }
    if let saved = Keychain.load(), let model = try? LibraryModel(saved: saved) {
      phase = .library(model)
      Task { await model.refresh() }
    } else if let link = FolderLink.load(), let model = try? LibraryModel(folder: link) {
      phase = .library(model)
      Task { await model.refresh() }
    } else {
      phase = .connect
    }
    if let link = waitingLink {
      waitingLink = nil
      pair(link)
    }
  }

  /// Opens the Library a `pond://pair` link names: scanned in the app, or opened from the Camera app.
  func pair(_ link: String) {
    pairingFailure = nil
    guard let code = Pairing(link: link) else {
      pairingFailure = .notACode
      return
    }
    switch phase {
    case .starting:
      waitingLink = link
      return
    case .library(let model):
      guard let saved = model.saved, saved.manifest.libraryId == code.libraryId else {
        pairingFailure = .alreadyConnected
        return
      }
      /// The same Library from a new code, such as after sync was set up again: take the new
      /// bucket and key. The same code again changes nothing.
      if saved.libraryKey == code.libraryKey, saved.place == .bucket(code.bucket) { return }
    case .connect:
      break
    }
    guard !pairing else { return }
    pairing = true
    Task {
      defer { pairing = false }
      do throws(ConnectFailure) {
        let saved = try await Connection.pair(code)
        do {
          if case .library(let stale) = phase { stale.removeLocalCopy() }
          try open(saved)
        } catch {
          pairingFailure = .bucketError
        }
      } catch {
        pairingFailure = error
      }
    }
  }

  /// Keeps the unlocked Library in the Keychain and opens it.
  func open(_ saved: SavedLibrary) throws {
    try Keychain.save(saved)
    let model = try LibraryModel(saved: saved)
    phase = .library(model)
    Task { await model.refresh() }
  }

  /// Opens a Library folder the person picked in Files, such as one in iCloud Drive.
  func openFolder(_ url: URL) {
    pairingFailure = nil
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    let link: FolderLink
    do {
      link = try Self.link(to: url)
    } catch {
      pairingFailure = error
      return
    }
    guard let model = try? LibraryModel(folder: link), (try? link.save()) != nil else {
      pairingFailure = .folderUnreadable
      return
    }
    phase = .library(model)
    Task { await model.refresh() }
  }

  /// A bookmark to `url`, once its `metadata.json` shows it's a Pond Library.
  private static func link(to url: URL) throws(ConnectFailure) -> FolderLink {
    var data: Data?
    var failure: NSError?
    NSFileCoordinator().coordinate(
      readingItemAt: url.appending(path: "metadata.json"), options: [], error: &failure
    ) { data = try? Data(contentsOf: $0) }
    guard failure == nil, let data else {
      throw FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) ? .notALibrary : .folderUnreadable
    }
    guard let metadata = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
      let id = metadata["id"] as? String, !id.isEmpty
    else { throw .notALibrary }
    guard let bookmark = try? url.bookmarkData() else { throw .folderUnreadable }
    return FolderLink(bookmark: bookmark, name: url.lastPathComponent, libraryId: id)
  }

  /// Forgets the Library on this iPhone. The bucket, Pond Sync or folder and other devices keep it.
  /// Pond Sync also forgets this iPhone, so its device token stops working.
  func disconnect() {
    if case .library(let model) = phase {
      if case .pondSync(let settings)? = model.saved?.place {
        Task { try? await PondSyncClient(server: settings.server, token: settings.token).signOut() }
      }
      model.removeLocalCopy()
    }
    Keychain.delete()
    FolderLink.delete()
    phase = .connect
  }

  var library: LibraryModel? {
    if case .library(let model) = phase { return model }
    return nil
  }
}

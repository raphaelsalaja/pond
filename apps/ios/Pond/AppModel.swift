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
      guard model.saved.manifest.libraryId == code.libraryId else {
        pairingFailure = .alreadyConnected
        return
      }
      /// The same Library from a new code, such as after sync was set up again: take the new
      /// bucket and key. The same code again changes nothing.
      if model.saved.libraryKey == code.libraryKey, model.saved.bucket == code.bucket { return }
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

  /// Forgets the Library on this iPhone. The bucket and other devices keep it.
  func disconnect() {
    if case .library(let model) = phase { model.removeLocalCopy() }
    Keychain.delete()
    phase = .connect
  }

  var library: LibraryModel? {
    if case .library(let model) = phase { return model }
    return nil
  }
}

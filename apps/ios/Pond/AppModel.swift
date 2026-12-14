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

  func start() {
    guard case .starting = phase else { return }
    if let saved = Keychain.load(), let model = try? LibraryModel(saved: saved) {
      phase = .library(model)
      Task { await model.refresh() }
    } else {
      phase = .connect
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

import Observation

/// Requests from outside the Library screen, such as a widget link or a Shortcut, for it to act on.
@Observable @MainActor
final class Router {
  static let shared = Router()

  /// The id of a Save to open.
  var openSave: String?
  /// Text to search for.
  var search: String?
  /// Counts links a Shortcut added to the Outbox, so the Library sends them.
  var outboxChanged = 0
}

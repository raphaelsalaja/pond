import AppIntents
import Foundation

/// Adds a link to the Library from Shortcuts or Siri, the way the share sheet does.
struct SaveLinkIntent: AppIntent {
  static let title: LocalizedStringResource = "Save Link"
  static let description = IntentDescription(
    "Adds a link to your Pond Library. Your computer turns it into a Save.")

  @Parameter(title: "Link") var url: URL

  @MainActor
  func perform() async throws -> some IntentResult & ProvidesDialog {
    guard url.scheme == "http" || url.scheme == "https" else {
      throw $url.needsValueError("Enter a web link, like https://example.com.")
    }
    guard Keychain.load() != nil else {
      return .result(dialog: "Open Pond and connect your Library first.")
    }
    try Outbox.add(link: url)
    Router.shared.outboxChanged += 1
    return .result(dialog: "Added to Pond.")
  }
}

/// Opens Pond searching for some text.
struct SearchPondIntent: AppIntent {
  static let title: LocalizedStringResource = "Search Pond"
  static let description = IntentDescription("Opens Pond and searches your Library.")
  static let openAppWhenRun = true

  @Parameter(title: "Search For") var text: String

  @MainActor
  func perform() async throws -> some IntentResult {
    Router.shared.search = text
    return .result()
  }
}

struct PondShortcuts: AppShortcutsProvider {
  static var appShortcuts: [AppShortcut] {
    AppShortcut(
      intent: SaveLinkIntent(), phrases: ["Save a link to \(.applicationName)"], shortTitle: "Save Link",
      systemImageName: "link.badge.plus")
    AppShortcut(
      intent: SearchPondIntent(), phrases: ["Search \(.applicationName)"], shortTitle: "Search",
      systemImageName: "magnifyingglass")
  }
}

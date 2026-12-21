import AppKit
import OSLog

private let log = Logger(subsystem: Bundle.main.bundleIdentifier ?? "so.pond.FinderAction", category: "save")

/// Principal class named in Info.plist as `PondFinderAction.ActionRequestHandler`.
/// Opens the selection with Pond through Launch Services, so a closed Pond launches and imports it as `open-file`.
/// Launch Services only opens files the sandboxed caller can read, which `action.entitlements` grants read-only.
final class ActionRequestHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let inputItems = context.inputItems as? [NSExtensionItem] ?? []
        let providerCount = inputItems.flatMap { $0.attachments ?? [] }.count
        if !inputItems.isEmpty && providerCount == 0 {
            log.warning("Save to Pond received \(inputItems.count) Finder item(s) with no attachments")
            context.completeRequest(returningItems: nil)
            return
        }
        Task {
            let extraction = await FinderItemResolver.extract(from: inputItems)
            let urls = extraction.urls
            if !extraction.failures.isEmpty {
                log.warning("Save to Pond skipped item detail: \(extraction.failures.joined(separator: " | "), privacy: .public)")
            }
            do {
                guard !urls.isEmpty else { throw saveError(nil) }
                try await openInPond(urls)
                context.completeRequest(returningItems: nil)
            } catch {
                /// Finder gets the error instead of a silent success, and Console keeps the cause.
                log.error("Save to Pond failed for \(urls.count) item(s): \(String(describing: error), privacy: .public)")
                context.cancelRequest(withError: saveError(error))
            }
        }
    }

    /// The extension ships at `Pond.app/Contents/PlugIns/<name>.appex`.
    private var pondApp: URL {
        Bundle.main.bundleURL
            .deletingLastPathComponent()
            .deletingLastPathComponent()
            .deletingLastPathComponent()
    }

    private func openInPond(_ urls: [URL]) async throws {
        let configuration = NSWorkspace.OpenConfiguration()
        configuration.activates = true
        _ = try await NSWorkspace.shared.open(
            urls,
            withApplicationAt: pondApp,
            configuration: configuration
        )
    }

    private func saveError(_ underlying: Error?) -> NSError {
        var info: [String: Any] = [NSLocalizedDescriptionKey: "Pond couldn't save the selected items."]
        if let underlying { info[NSUnderlyingErrorKey] = underlying }
        return NSError(domain: "so.pond.FinderAction", code: 1, userInfo: info)
    }
}

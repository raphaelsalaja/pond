import AppKit
import OSLog
import UniformTypeIdentifiers

private let log = Logger(subsystem: Bundle.main.bundleIdentifier ?? "so.pond.FinderAction", category: "save")

/// Principal class named in Info.plist as `PondFinderAction.ActionRequestHandler`.
/// Opens the selection with Pond through Launch Services, so a closed Pond launches and imports it as `open-file`.
/// Launch Services only opens files the sandboxed caller can read, which `action.entitlements` grants read-only.
final class ActionRequestHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let providers = (context.inputItems as? [NSExtensionItem] ?? [])
            .flatMap { $0.attachments ?? [] }
        Task {
            var urls: [URL] = []
            for provider in providers {
                if let url = await loadFileURL(provider) { urls.append(url) }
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

    private func loadFileURL(_ provider: NSItemProvider) async -> URL? {
        let type = UTType.fileURL.identifier
        guard provider.hasItemConformingToTypeIdentifier(type) else { return nil }
        let item = try? await provider.loadItem(forTypeIdentifier: type)
        if let url = item as? URL { return url }
        if let data = item as? Data { return URL(dataRepresentation: data, relativeTo: nil) }
        return nil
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

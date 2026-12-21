import AppKit
import UniformTypeIdentifiers

struct FinderItemExtraction {
    let urls: [URL]
    let failures: [String]
}

enum FinderItemResolver {
    static let finderNodeTypeIdentifier = "com.apple.finder.node"

    static func extract(from inputItems: [NSExtensionItem]) async -> FinderItemExtraction {
        let providers = inputItems.flatMap { $0.attachments ?? [] }
        var urls: [URL] = []
        var failures: [String] = []
        for (index, provider) in providers.enumerated() {
            switch await fileURL(from: provider) {
            case .success(let url):
                urls.append(url)
            case .failure(let reason):
                failures.append("attachment \(index + 1): \(reason)")
            }
        }
        return FinderItemExtraction(urls: urls, failures: failures)
    }

    private enum LoadOutcome {
        case success(URL)
        case failure(String)
    }

    private static func fileURL(from provider: NSItemProvider) async -> LoadOutcome {
        var reasons: [String] = []
        let note = { (label: String, error: Error) in
            if reasons.count < 3 { reasons.append("\(label): \(error.localizedDescription)") }
        }

        if provider.canLoadObject(ofClass: NSURL.self) {
            do {
                if let url = try await loadURLObject(from: provider) { return .success(url) }
            } catch {
                note("URL object", error)
            }
        }

        let preferredTypes = [UTType.fileURL.identifier, finderNodeTypeIdentifier]
        for type in preferredTypes where provider.hasItemConformingToTypeIdentifier(type) {
            do {
                let item = try await provider.loadItem(forTypeIdentifier: type)
                if let url = url(from: item) { return .success(url) }
            } catch {
                note(type, error)
            }
        }

        for type in candidateTypeIdentifiers(for: provider) {
            do {
                if let url = try await loadInPlaceFileURL(from: provider, type: type) {
                    return .success(url)
                }
            } catch {
                note("\(type) in-place representation", error)
            }
        }

        if provider.canLoadObject(ofClass: NSString.self) {
            do {
                if let url = try await loadStringObject(from: provider) { return .success(url) }
            } catch {
                note("string object", error)
            }
        }

        for type in candidateTypeIdentifiers(for: provider) {
            do {
                if let url = try await loadDataFileURL(from: provider, type: type) {
                    return .success(url)
                }
            } catch {
                note("\(type) data representation", error)
            }
        }

        let types = provider.registeredTypeIdentifiers.joined(separator: ", ")
        guard !reasons.isEmpty else { return .failure("no file representation in [\(types)]") }
        return .failure("\(reasons.joined(separator: "; ")) in [\(types)]")
    }

    private static func candidateTypeIdentifiers(for provider: NSItemProvider) -> [String] {
        var identifiers: [String] = []
        for type in [UTType.fileURL.identifier, finderNodeTypeIdentifier] + provider.registeredTypeIdentifiers {
            if !identifiers.contains(type), provider.hasItemConformingToTypeIdentifier(type) {
                identifiers.append(type)
            }
        }
        return identifiers
    }

    private static func loadURLObject(from provider: NSItemProvider) async throws -> URL? {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<URL?, Error>) in
            provider.loadObject(ofClass: NSURL.self) { object, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume(returning: (object as? URL).flatMap(normalize))
                }
            }
        }
    }

    private static func loadStringObject(from provider: NSItemProvider) async throws -> URL? {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<URL?, Error>) in
            provider.loadObject(ofClass: NSString.self) { object, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume(returning: (object as? String).flatMap(url(from:)))
                }
            }
        }
    }

    private static func loadInPlaceFileURL(from provider: NSItemProvider, type: String) async throws -> URL? {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<URL?, Error>) in
            provider.loadInPlaceFileRepresentation(forTypeIdentifier: type) { url, isInPlace, error in
                if let error {
                    continuation.resume(throwing: error)
                } else if isInPlace, let url {
                    continuation.resume(returning: normalize(url))
                } else {
                    continuation.resume(returning: nil)
                }
            }
        }
    }

    private static func loadDataFileURL(from provider: NSItemProvider, type: String) async throws -> URL? {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<URL?, Error>) in
            provider.loadDataRepresentation(forTypeIdentifier: type) { data, error in
                if let error {
                    continuation.resume(throwing: error)
                } else {
                    continuation.resume(returning: data.flatMap(url(from:)))
                }
            }
        }
    }

    private static func url(from item: Any?) -> URL? {
        switch item {
        case let url as URL:
            return normalize(url)
        case let string as String:
            return url(from: string)
        case let data as Data:
            return url(from: data)
        case let values as [Any]:
            for value in values {
                if let url = url(from: value) { return url }
            }
            return nil
        default:
            return nil
        }
    }

    private static func url(from string: String) -> URL? {
        let trimmed = string.trimmingCharacters(in: .whitespacesAndNewlines)
            .trimmingCharacters(in: CharacterSet(charactersIn: "\0"))
        if let url = URL(string: trimmed), url.isFileURL { return normalize(url) }
        let path = (trimmed as NSString).expandingTildeInPath
        if path.hasPrefix("/") { return normalize(URL(fileURLWithPath: path)) }
        return nil
    }

    private static func url(from data: Data) -> URL? {
        if let url = URL(dataRepresentation: data, relativeTo: nil), url.isFileURL {
            return normalize(url)
        }
        if let url = try? NSKeyedUnarchiver.unarchivedObject(ofClass: NSURL.self, from: data) {
            return normalize(url as URL)
        }
        var stale = false
        if let url = try? URL(
            resolvingBookmarkData: data,
            options: [.withoutUI, .withoutMounting],
            relativeTo: nil,
            bookmarkDataIsStale: &stale
        ) {
            return normalize(url)
        }
        for encoding in [String.Encoding.utf8, .utf16] {
            if let string = String(data: data, encoding: encoding), let url = url(from: string) {
                return url
            }
        }
        if let object = try? PropertyListSerialization.propertyList(from: data, format: nil) {
            return url(from: object)
        }
        return nil
    }

    private static func normalize(_ url: URL) -> URL? {
        guard url.isFileURL else { return nil }
        if let pathURL = (url as NSURL).filePathURL { return pathURL }
        let standardized = url.standardizedFileURL
        return standardized.path.isEmpty ? nil : standardized
    }
}

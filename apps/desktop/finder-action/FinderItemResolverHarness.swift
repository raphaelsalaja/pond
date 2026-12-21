import AppKit
import Foundation

func fileResourceIdentifier(for path: String) -> Data? {
    let values = try? URL(fileURLWithPath: path).resourceValues(forKeys: [.fileResourceIdentifierKey])
    return values?.fileResourceIdentifier as? Data
}

func finderFileReference(for path: String) -> String? {
    guard
        let values = try? URL(fileURLWithPath: path).resourceValues(forKeys: [.volumeIdentifierKey, .fileIdentifierKey]),
        let volumeData = values.volumeIdentifier as? Data,
        let fileIdentifier = values.fileIdentifier
    else { return nil }
    var volumeIdentifier: UInt64 = 0
    for (index, byte) in volumeData.prefix(8).enumerated() {
        volumeIdentifier |= UInt64(byte) << UInt64(index * 8)
    }
    return "file:///.file/id=\(volumeIdentifier).\(fileIdentifier)/"
}

func extensionItem(_ providers: [NSItemProvider]) -> NSExtensionItem {
    let item = NSExtensionItem()
    item.attachments = providers
    return item
}

func expect(_ condition: Bool, _ name: String, _ detail: String = "") -> Bool {
    print("\(condition ? "PASS" : "FAIL"): \(name)\(detail.isEmpty ? "" : " — \(detail)")")
    return condition
}

func expectSameFile(_ urls: [URL], _ path: String, _ name: String) -> Bool {
    let actual = urls.count == 1 ? fileResourceIdentifier(for: urls[0].path) : nil
    let matches = actual != nil && actual == fileResourceIdentifier(for: path)
    return expect(matches, name, urls.map(\.path).joined(separator: ","))
}

@main
struct FinderItemResolverHarness {
    static func main() async {
        guard CommandLine.arguments.count > 1 else {
            print("FAIL: missing scratch directory")
            exit(1)
        }
        let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let file = root.appendingPathComponent("probe-image.png")
        let folder = root.appendingPathComponent("folder", isDirectory: true)
        do {
            try Data("probe".utf8).write(to: file)
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        } catch {
            print("FAIL: scratch setup — \(error.localizedDescription)")
            exit(1)
        }

        guard
            let reference = finderFileReference(for: file.path),
            let folderReference = finderFileReference(for: folder.path)
        else {
            print("FAIL: file reference setup")
            exit(1)
        }

        var ok = true
        let direct = NSItemProvider(object: NSURL(fileURLWithPath: file.path))
        let directResult = await FinderItemResolver.extract(from: [extensionItem([direct])])
        ok = expectSameFile(directResult.urls, file.path, "public.file-url object") && ok

        let finderString = NSItemProvider(item: reference as NSString, typeIdentifier: FinderItemResolver.finderNodeTypeIdentifier)
        let stringResult = await FinderItemResolver.extract(from: [extensionItem([finderString])])
        ok = expectSameFile(stringResult.urls, file.path, "finder.node string reference") && ok

        let dataProvider = NSItemProvider()
        dataProvider.registerDataRepresentation(forTypeIdentifier: FinderItemResolver.finderNodeTypeIdentifier, visibility: .all) { completion in
            completion(Data(reference.utf8), nil)
            return nil
        }
        let dataResult = await FinderItemResolver.extract(from: [extensionItem([dataProvider])])
        ok = expectSameFile(dataResult.urls, file.path, "finder.node data reference") && ok

        let folderProvider = NSItemProvider(item: folderReference as NSString, typeIdentifier: FinderItemResolver.finderNodeTypeIdentifier)
        let folderResult = await FinderItemResolver.extract(from: [extensionItem([folderProvider])])
        ok = expectSameFile(folderResult.urls, folder.path, "finder.node folder reference") && ok

        let inPlaceProvider = NSItemProvider()
        inPlaceProvider.registerFileRepresentation(forTypeIdentifier: "public.png", fileOptions: [.openInPlace], visibility: .all) { completion in
            completion(file, true, nil)
            return nil
        }
        let inPlaceResult = await FinderItemResolver.extract(from: [extensionItem([inPlaceProvider])])
        ok = expectSameFile(inPlaceResult.urls, file.path, "content type in-place file") && ok

        let emptyResult = await FinderItemResolver.extract(from: [extensionItem([NSItemProvider()])])
        ok = expect(emptyResult.urls.isEmpty && !emptyResult.failures.isEmpty, "unrelated provider reports extraction failure", emptyResult.failures.joined(separator: " | ")) && ok

        exit(ok ? 0 : 1)
    }
}

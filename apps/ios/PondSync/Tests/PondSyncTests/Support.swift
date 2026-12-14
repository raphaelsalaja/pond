import CryptoKit
import Foundation

/// `packages/sync/test-vectors`, found from this file so `swift test` works from any folder.
let vectorsFolder = URL(fileURLWithPath: #filePath)
  .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
  .appending(path: "packages/sync/test-vectors")

func loadJSON(_ url: URL) throws -> [String: Any] {
  try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? [String: Any] ?? [:]
}

func fromHex(_ text: String) -> Data {
  var out = Data()
  var index = text.startIndex
  while index < text.endIndex {
    let next = text.index(index, offsetBy: 2)
    out.append(UInt8(text[index..<next], radix: 16)!)
    index = next
  }
  return out
}

func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }

extension SymmetricKey {
  var data: Data { withUnsafeBytes { Data($0) } }
}

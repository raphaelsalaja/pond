import Foundation
import Testing

@testable import PondSync

/// Reads `packages/sync/test-vectors/pairing-v1.txt`, the link the desktop shows for `bucket-v1`.
@Suite struct PairingTests {
  let link: String
  let expected: [String: Any]
  var store: DirectoryStore {
    DirectoryStore(root: vectorsFolder.appending(path: "bucket-v1/objects"))
  }

  init() throws {
    link = try String(contentsOf: vectorsFolder.appending(path: "pairing-v1.txt"), encoding: .utf8)
      .trimmingCharacters(in: .whitespacesAndNewlines)
    expected = try loadJSON(vectorsFolder.appending(path: "bucket-v1/expected.json"))
  }

  @Test func readsTheLinkTheDesktopShows() throws {
    let pairing = try #require(Pairing(link: link))
    #expect(pairing.bucket.bucket == "pond-library")
    #expect(pairing.bucket.region == "auto")
    #expect(pairing.bucket.secretAccessKey == "secret/with+symbols=")
    #expect(pairing.libraryId == expected["libraryId"] as? String)
  }

  @Test func opensTheLibraryWithNothingToType() async throws {
    let pairing = try #require(Pairing(link: link))
    let opened = try await RemoteLibrary.open(store, pairing: pairing)
    let withPassword = try await RemoteLibrary.open(store, secret: expected["password"] as! String)
    #expect(opened.keys.libraryKey == withPassword.keys.libraryKey)
    let reader = LibraryReader(remote: store, keys: opened.keys, state: MemoryState())
    #expect(try await reader.pull().isEmpty == false)
  }

  @Test func refusesACodeForAnotherLibrary() async throws {
    var other = try #require(Pairing(link: link))
    other.libraryId = "another"
    await #expect(throws: SyncError.wrongSecret) {
      _ = try await RemoteLibrary.open(store, pairing: other)
    }
    var stale = try #require(Pairing(link: link))
    stale.libraryKey = Data(repeating: 1, count: 32)
    await #expect(throws: SyncError.wrongSecret) {
      _ = try await RemoteLibrary.open(store, pairing: stale)
    }
  }

  @Test func refusesWhatIsntAPairingLink() {
    #expect(Pairing(link: "https://pond.so") == nil)
    #expect(Pairing(link: "pond://pair?c=bm90IGpzb24") == nil)
    #expect(Pairing(link: String(link.dropLast(4))) == nil)
  }
}

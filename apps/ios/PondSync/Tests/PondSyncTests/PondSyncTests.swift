import Foundation
import Testing

@testable import PondSync

/// A Pond Sync server answered in memory: it serves `bucket-v1` as Library `library-1` to
/// `Bearer ps_good`, signs in with code `123456`, and records each request.
final class FakePondSync: URLProtocol, @unchecked Sendable {
  nonisolated(unsafe) static var requests: [String] = []
  nonisolated(unsafe) static var stored: [String: Data] = [:]
  static let lock = NSLock()
  static var root: URL { vectorsFolder.appending(path: "bucket-v1/objects") }

  static func session() -> URLSession {
    let configuration = URLSessionConfiguration.ephemeral
    configuration.protocolClasses = [FakePondSync.self]
    return URLSession(configuration: configuration)
  }

  override class func canInit(with request: URLRequest) -> Bool { true }
  override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
  override func stopLoading() {}

  override func startLoading() {
    let request = self.request
    let url = request.url!
    let method = request.httpMethod ?? "GET"
    let body = request.httpBody ?? request.httpBodyStream.map(Self.drain) ?? Data()
    Self.lock.withLock { Self.requests.append("\(method) \(url.path(percentEncoded: true))") }
    let (status, data) = Self.answer(
      method: method, url: url, body: body,
      authorized: request.value(forHTTPHeaderField: "Authorization") == "Bearer ps_good")
    let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: nil)!
    client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
    client?.urlProtocol(self, didLoad: data)
    client?.urlProtocolDidFinishLoading(self)
  }

  private static func drain(_ stream: InputStream) -> Data {
    var data = Data()
    stream.open()
    defer { stream.close() }
    var buffer = [UInt8](repeating: 0, count: 65_536)
    while stream.hasBytesAvailable {
      let count = stream.read(&buffer, maxLength: buffer.count)
      if count <= 0 { break }
      data.append(buffer, count: count)
    }
    return data
  }

  private static func failure(_ status: Int, _ code: String) -> (Int, Data) {
    (status, Data(#"{"error":"\#(code)","message":"Pond Sync refused it."}"#.utf8))
  }

  private static func answer(method: String, url: URL, body: Data, authorized: Bool) -> (Int, Data) {
    let path = url.path(percentEncoded: true)
    switch (method, path) {
    case ("POST", "/v1/auth/code"):
      return (200, Data(#"{"sent":true}"#.utf8))
    case ("POST", "/v1/auth/token"):
      let input = (try? JSONDecoder().decode([String: String].self, from: body)) ?? [:]
      guard input["code"] == "123456" else { return failure(400, "code_wrong") }
      return (200, Data(#"{"token":"ps_good","device":{"id":"d","name":"iPhone"},"account":{"email":"fish@example.com"}}"#.utf8))
    default:
      break
    }
    guard authorized else { return failure(401, "signed_out") }
    if path == "/v1/libraries" {
      return (
        200,
        Data(
          #"{"libraries":[{"id":"old","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-02T00:00:00.000Z","usedBytes":1},{"id":"library-1","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-12-14T00:00:00.000Z","usedBytes":2}]}"#
            .utf8)
      )
    }
    let library = "/v1/libraries/library-1"
    guard path.hasPrefix(library) else { return failure(404, "not_found") }
    if path == "\(library)/folders" {
      let prefix = URLComponents(url: url, resolvingAgainstBaseURL: false)?
        .queryItems?.first { $0.name == "prefix" }?.value ?? ""
      let names = (try? FileManager.default.contentsOfDirectory(
        at: root.appending(path: prefix), includingPropertiesForKeys: [.isDirectoryKey])) ?? []
      let folders = names.filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }
        .map(\.lastPathComponent).sorted()
      let json = try! JSONEncoder().encode(["folders": folders])
      return (200, json)
    }
    let key = String(path.dropFirst("\(library)/objects/".count)).removingPercentEncoding ?? ""
    switch method {
    case "PUT":
      lock.withLock { stored[key] = body }
      return (200, Data(#"{"stored":true}"#.utf8))
    case "HEAD":
      return (FileManager.default.fileExists(atPath: root.appending(path: key).path(percentEncoded: false)) ? 200 : 404, Data())
    default:
      if let data = lock.withLock({ stored[key] }) { return (200, data) }
      guard let data = try? Data(contentsOf: root.appending(path: key)) else { return failure(404, "not_found") }
      return (200, data)
    }
  }
}

@Suite(.serialized) struct PondSyncTests {
  let expected: [String: Any]

  init() throws {
    expected = try loadJSON(vectorsFolder.appending(path: "bucket-v1/expected.json"))
  }

  func settings(token: String = "ps_good") -> PondSyncSettings {
    PondSyncSettings(server: "https://sync.test/", email: "fish@example.com", token: token, libraryId: "library-1")
  }

  @Test func signsInWithTheEmailedCode() async throws {
    let client = PondSyncClient(server: "https://sync.test", session: FakePondSync.session())
    try await client.requestCode(email: "fish@example.com")
    await #expect(throws: SyncError.bucket(status: 400, code: "code_wrong", message: "Pond Sync refused it.")) {
      _ = try await client.signIn(email: "fish@example.com", code: "000000", device: "iPhone")
    }
    let signedIn = try await client.signIn(email: "fish@example.com", code: "123 456", device: "iPhone")
    #expect(signedIn.token == "ps_good")
    #expect(signedIn.email == "fish@example.com")

    let libraries = try await PondSyncClient(
      server: "https://sync.test", token: signedIn.token, session: FakePondSync.session()
    ).libraries()
    #expect(libraries.map(\.id) == ["library-1", "old"])
  }

  @Test func opensAndReadsALibraryKeptInPondSync() async throws {
    let store = PondSyncStore(settings: settings(), session: FakePondSync.session())
    let opened = try await RemoteLibrary.open(store, secret: expected["password"] as! String)
    #expect(opened.manifest.libraryId == expected["libraryId"] as? String)
    let reader = LibraryReader(remote: store, keys: opened.keys, state: MemoryState())
    #expect(try await reader.pull().isEmpty == false)
  }

  @Test func escapesKeysAndRefusesOnesThatLeaveTheLibrary() async throws {
    let store = PondSyncStore(settings: settings(), session: FakePondSync.session())
    try await store.put("chunks/a b+c", Data("sealed".utf8))
    #expect(try await store.get("chunks/a b+c") == Data("sealed".utf8))
    #expect(FakePondSync.lock.withLock { FakePondSync.requests }.contains(
      "PUT /v1/libraries/library-1/objects/chunks/a%20b%2Bc"))
    for key in ["../other", "chunks//x", "chunks/."] {
      await #expect(throws: SyncError.self) { try await store.put(key, Data()) }
    }
  }

  @Test func saysToSignInAgainWhenTheTokenIsRevoked() async throws {
    let store = PondSyncStore(settings: settings(token: "ps_revoked"), session: FakePondSync.session())
    await #expect(throws: SyncError.bucket(status: 401, code: "signed_out", message: "Pond Sync refused it.")) {
      _ = try await store.listFolders("")
    }
  }
}

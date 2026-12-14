import Foundation

/// Pond's own sync service: sign in with an emailed code, and it keeps the encrypted Library.
/// It mirrors `packages/sync/src/pond-sync.ts`. A server someone hosts themselves gives its own address.
public enum PondSyncService {
  public static let url = "https://sync.pond.so"
}

/// Where this iPhone's Library lives in Pond Sync, and the device token that reaches it.
public struct PondSyncSettings: Codable, Hashable, Sendable {
  public var server: String
  public var email: String
  public var token: String
  public var libraryId: String

  public init(server: String, email: String, token: String, libraryId: String) {
    self.server = server
    self.email = email
    self.token = token
    self.libraryId = libraryId
  }
}

/// A Library kept in Pond Sync, as the account lists it.
public struct PondSyncLibrary: Decodable, Hashable, Sendable, Identifiable {
  public var id: String
  public var createdAt: String
  public var updatedAt: String
  public var usedBytes: Int
}

/// Pond Sync's answers come back as `SyncError.bucket` with its stable error code, such as
/// `signed_out`, `plan_required`, `quota_exceeded` or `code_wrong`.
struct PondSyncRequester: Sendable {
  let base: String
  let token: String?
  let session: URLSession

  init(server: String, token: String?, session: URLSession) {
    var trimmed = server.trimmingCharacters(in: .whitespaces)
    while trimmed.hasSuffix("/") { trimmed.removeLast() }
    base = trimmed
    self.token = token
    self.session = session
  }

  func send(
    _ method: String, _ path: String, json: [String: String]? = nil, body: Data? = nil
  ) async throws -> (Data, HTTPURLResponse) {
    guard let url = URL(string: base + path), url.scheme == "https" || url.scheme == "http" else {
      throw SyncError.unreachable("Pond Sync's address isn't a web address.")
    }
    var request = URLRequest(url: url)
    request.httpMethod = method
    if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
    if let json {
      request.setValue("application/json", forHTTPHeaderField: "Content-Type")
      request.httpBody = try JSONEncoder().encode(json)
    } else if let body {
      request.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
      request.httpBody = body
    }
    do {
      let (data, response) = try await session.data(for: request)
      guard let http = response as? HTTPURLResponse else {
        throw SyncError.unreachable("Pond Sync didn't answer over HTTP.")
      }
      return (data, http)
    } catch let error as SyncError {
      throw error
    } catch {
      throw SyncError.unreachable(error.localizedDescription)
    }
  }

  func check(_ response: HTTPURLResponse, _ data: Data) throws {
    guard !(200..<300).contains(response.statusCode) else { return }
    struct Failure: Decodable {
      var error: String?
      var message: String?
    }
    let failure = try? JSONDecoder().decode(Failure.self, from: data)
    throw SyncError.bucket(
      status: response.statusCode,
      code: failure?.error ?? String(response.statusCode),
      message: failure?.message ?? "Pond Sync answered \(response.statusCode).")
  }

  func read<T: Decodable>(_ type: T.Type, _ data: Data) throws -> T {
    do {
      return try JSONDecoder().decode(type, from: data)
    } catch {
      throw SyncError.malformed("Pond Sync sent an answer this version of Pond doesn't understand.")
    }
  }
}

/// Signing in to Pond Sync and listing the account's Libraries.
public struct PondSyncClient: Sendable {
  let requester: PondSyncRequester

  public init(server: String = PondSyncService.url, token: String? = nil, session: URLSession = .shared) {
    requester = PondSyncRequester(server: server, token: token, session: session)
  }

  /// Emails a 6-digit sign-in code.
  public func requestCode(email: String) async throws {
    let (data, response) = try await requester.send("POST", "/v1/auth/code", json: ["email": email])
    try requester.check(response, data)
  }

  /// Trades the emailed code for this device's token. Spaces in the code are dropped.
  public func signIn(email: String, code: String, device: String) async throws -> (token: String, email: String) {
    struct SignedIn: Decodable {
      struct Account: Decodable { var email: String }
      var token: String
      var account: Account
    }
    let digits = code.filter { !$0.isWhitespace }
    let (data, response) = try await requester.send(
      "POST", "/v1/auth/token", json: ["email": email, "code": digits, "device": device])
    try requester.check(response, data)
    let signedIn = try requester.read(SignedIn.self, data)
    return (signedIn.token, signedIn.account.email)
  }

  /// The account's Libraries, most recently changed first.
  public func libraries() async throws -> [PondSyncLibrary] {
    struct Libraries: Decodable { var libraries: [PondSyncLibrary] }
    let (data, response) = try await requester.send("GET", "/v1/libraries")
    try requester.check(response, data)
    return try requester.read(Libraries.self, data).libraries.sorted { $0.updatedAt > $1.updatedAt }
  }

  /// Signs this device out. Its token stops working on every request after this one.
  public func signOut() async throws {
    let (data, response) = try await requester.send("DELETE", "/v1/session")
    try requester.check(response, data)
  }
}

/// A `RemoteStore` that keeps one Library in Pond Sync, the same as `createPondSyncStore`.
public struct PondSyncStore: RemoteStore {
  public let settings: PondSyncSettings
  let requester: PondSyncRequester

  public init(settings: PondSyncSettings, session: URLSession = .shared) {
    self.settings = settings
    requester = PondSyncRequester(server: settings.server, token: settings.token, session: session)
  }

  private var libraryPath: String {
    "/v1/libraries/\(Self.escape(settings.libraryId))"
  }

  /// Each segment is escaped on its own, and a key that could leave the Library is refused here.
  private func objectPath(_ key: String) throws -> String {
    let parts = key.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    if parts.contains(where: { $0.isEmpty || $0 == "." || $0 == ".." }) {
      throw SyncError.malformed("Pond doesn't write a key like \(key).")
    }
    return "\(libraryPath)/objects/" + parts.map(Self.escape).joined(separator: "/")
  }

  private static func escape(_ part: String) -> String {
    var allowed = CharacterSet.alphanumerics
    allowed.insert(charactersIn: "-._~")
    return part.addingPercentEncoding(withAllowedCharacters: allowed) ?? part
  }

  public func get(_ key: String) async throws -> Data? {
    let (data, response) = try await requester.send("GET", objectPath(key))
    if response.statusCode == 404 { return nil }
    try requester.check(response, data)
    return data
  }

  public func put(_ key: String, _ body: Data) async throws {
    let (data, response) = try await requester.send("PUT", objectPath(key), body: body)
    try requester.check(response, data)
  }

  public func exists(_ key: String) async throws -> Bool {
    let (data, response) = try await requester.send("HEAD", objectPath(key))
    if response.statusCode == 404 { return false }
    try requester.check(response, data)
    return true
  }

  public func listFolders(_ prefix: String) async throws -> [String] {
    struct Folders: Decodable { var folders: [String] }
    let (data, response) = try await requester.send(
      "GET", "\(libraryPath)/folders?prefix=\(Self.escape(prefix))")
    try requester.check(response, data)
    return try requester.read(Folders.self, data).folders
  }
}

import CryptoKit
import Foundation

/// The bucket a Library syncs through, as Settings → Sync on the desktop asks for it.
public struct BucketSettings: Codable, Hashable, Sendable {
  /// Such as `https://<account>.r2.cloudflarestorage.com`. Empty for Amazon S3.
  public var endpoint: String
  /// `auto` for Cloudflare R2.
  public var region: String
  public var bucket: String
  public var accessKeyId: String
  public var secretAccessKey: String

  public init(endpoint: String, region: String, bucket: String, accessKeyId: String, secretAccessKey: String) {
    self.endpoint = endpoint
    self.region = region
    self.bucket = bucket
    self.accessKeyId = accessKeyId
    self.secretAccessKey = secretAccessKey
  }
}

/// A `RemoteStore` over any S3-compatible API, signed with AWS Signature Version 4.
/// It builds the same URLs as `packages/sync/src/s3-store.ts`: path-style under the endpoint, and keys under `pond-sync/`.
public struct S3Store: RemoteStore {
  public let settings: BucketSettings
  public let prefix: String
  let session: URLSession

  public init(settings: BucketSettings, prefix: String = "pond-sync", session: URLSession = .shared) {
    self.settings = settings
    self.prefix = prefix.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
    self.session = session
  }

  public func get(_ key: String) async throws -> Data? {
    let (data, response) = try await send("GET", path: objectPath(key))
    if response.statusCode == 404 { return nil }
    try check(response, data)
    return data
  }

  public func put(_ key: String, _ body: Data) async throws {
    let (data, response) = try await send(
      "PUT", path: objectPath(key), body: body, contentType: "application/octet-stream")
    try check(response, data)
  }

  public func exists(_ key: String) async throws -> Bool {
    let (data, response) = try await send("HEAD", path: objectPath(key))
    if response.statusCode == 404 { return false }
    try check(response, data)
    return true
  }

  public func listFolders(_ folder: String) async throws -> [String] {
    let full = fullKey(folder)
    var names: [String] = []
    var token: String?
    repeat {
      var query = [("list-type", "2"), ("prefix", full), ("delimiter", "/")]
      if let token { query.append(("continuation-token", token)) }
      let (data, response) = try await send("GET", path: basePath, query: query)
      try check(response, data)
      let xml = String(decoding: data, as: UTF8.self)
      for block in Self.tags(xml, "CommonPrefixes") {
        if let found = Self.tags(block, "Prefix").first, found.hasPrefix(full) {
          let name = String(found.dropFirst(full.count)).trimmingCharacters(
            in: CharacterSet(charactersIn: "/"))
          if !name.isEmpty { names.append(name) }
        }
      }
      token = Self.tags(xml, "IsTruncated").first == "true"
        ? Self.tags(xml, "NextContinuationToken").first : nil
    } while token != nil
    return names.sorted()
  }

  // MARK: Requests

  private var endpoint: String {
    settings.endpoint.trimmingCharacters(in: .whitespaces).trimmingCharacters(
      in: CharacterSet(charactersIn: "/"))
  }

  /// `https://host` for the endpoint, or the bucket's own Amazon S3 host.
  private var origin: String {
    endpoint.isEmpty ? "https://\(settings.bucket).s3.\(settings.region).amazonaws.com" : endpoint
  }

  /// Path-style under a custom endpoint; Amazon S3 puts the bucket in the host instead.
  private var basePath: String {
    endpoint.isEmpty ? "/" : "/\(Self.encode(settings.bucket))/"
  }

  private func fullKey(_ key: String) -> String { prefix.isEmpty ? key : "\(prefix)/\(key)" }

  private func objectPath(_ key: String) -> String {
    basePath + fullKey(key).split(separator: "/", omittingEmptySubsequences: false)
      .map { Self.encode(String($0)) }.joined(separator: "/")
  }

  private func send(
    _ method: String, path: String, query: [(String, String)] = [], body: Data = Data(),
    contentType: String? = nil, now: Date = Date()
  ) async throws -> (Data, HTTPURLResponse) {
    guard let originURL = URL(string: origin), let host = originURL.host() else {
      throw SyncError.unreachable("The endpoint isn't a web address.")
    }
    let hostHeader = originURL.port.map { "\(host):\($0)" } ?? host
    let encoded: [(name: String, value: String)] = query.map { pair in
      (name: Self.encode(pair.0), value: Self.encode(pair.1))
    }
    let ordered = encoded.sorted { left, right in
      left.name == right.name ? left.value < right.value : left.name < right.name
    }
    let canonicalQuery: String = ordered.map { pair in "\(pair.name)=\(pair.value)" }
      .joined(separator: "&")
    let originPath = originURL.path(percentEncoded: true)
    let fullPath = (originPath.hasSuffix("/") ? String(originPath.dropLast()) : originPath) + path
    var components = "\(originURL.scheme ?? "https")://\(hostHeader)\(fullPath)"
    if !canonicalQuery.isEmpty { components += "?\(canonicalQuery)" }
    guard let url = URL(string: components) else {
      throw SyncError.unreachable("The endpoint isn't a web address.")
    }

    let payloadHash = Crypto.sha256(body)
    var headers = ["host": hostHeader]
    if let contentType { headers["content-type"] = contentType }
    let signed = Self.sign(
      method: method, path: fullPath, query: canonicalQuery, headers: headers,
      payloadHash: payloadHash, date: now, settings: settings)

    var request = URLRequest(url: url)
    request.httpMethod = method
    for (name, value) in signed where name != "host" { request.setValue(value, forHTTPHeaderField: name) }
    if method == "PUT" { request.httpBody = body }

    do {
      let (data, response) = try await session.data(for: request)
      guard let http = response as? HTTPURLResponse else {
        throw SyncError.unreachable("The bucket didn't answer over HTTP.")
      }
      return (data, http)
    } catch let error as SyncError {
      throw error
    } catch {
      throw SyncError.unreachable(error.localizedDescription)
    }
  }

  /// AWS Signature Version 4 for S3. Returns `headers` plus `x-amz-date`, `x-amz-content-sha256` and `authorization`.
  /// `path` is already percent-encoded and `query` is the canonical query string.
  static func sign(
    method: String, path: String, query: String, headers: [String: String], payloadHash: String,
    date: Date, settings: BucketSettings
  ) -> [String: String] {
    let amzDate = amzDate(date)
    let day = String(amzDate.prefix(8))
    var all = headers
    all["x-amz-content-sha256"] = payloadHash
    all["x-amz-date"] = amzDate
    let names = all.keys.map { $0.lowercased() }.sorted()
    let lowered = Dictionary(uniqueKeysWithValues: all.map { ($0.key.lowercased(), $0.value) })
    let signedHeaders = names.joined(separator: ";")
    let canonicalHeaders = names.map { name in
      "\(name):\(lowered[name]!.trimmingCharacters(in: .whitespaces))\n"
    }.joined()
    let canonicalRequest = [method, path, query, canonicalHeaders, signedHeaders, payloadHash]
      .joined(separator: "\n")
    let scope = "\(day)/\(settings.region)/s3/aws4_request"
    let stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, Crypto.sha256(Data(canonicalRequest.utf8))]
      .joined(separator: "\n")
    var key = SymmetricKey(data: Data("AWS4\(settings.secretAccessKey)".utf8))
    for part in [day, settings.region, "s3", "aws4_request"] {
      key = SymmetricKey(data: Data(HMAC<SHA256>.authenticationCode(for: Data(part.utf8), using: key)))
    }
    let signature = Crypto.hex(
      Data(HMAC<SHA256>.authenticationCode(for: Data(stringToSign.utf8), using: key)))
    all["authorization"] =
      "AWS4-HMAC-SHA256 Credential=\(settings.accessKeyId)/\(scope), SignedHeaders=\(signedHeaders), Signature=\(signature)"
    return all
  }

  private func check(_ response: HTTPURLResponse, _ data: Data) throws {
    guard !(200..<300).contains(response.statusCode) else { return }
    let xml = String(decoding: data, as: UTF8.self)
    throw SyncError.bucket(
      status: response.statusCode,
      code: Self.tags(xml, "Code").first ?? String(response.statusCode),
      message: Self.tags(xml, "Message").first ?? "The bucket answered \(response.statusCode).")
  }

  // MARK: Helpers

  /// RFC 3986 unreserved characters stay; everything else is percent-encoded, as SigV4 requires.
  static func encode(_ text: String) -> String {
    let unreserved = CharacterSet(charactersIn:
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
    return text.addingPercentEncoding(withAllowedCharacters: unreserved) ?? text
  }

  static func amzDate(_ date: Date) -> String {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(identifier: "UTC")
    formatter.dateFormat = "yyyyMMdd'T'HHmmss'Z'"
    return formatter.string(from: date)
  }

  static func tags(_ xml: String, _ name: String) -> [String] {
    var found: [String] = []
    var rest = xml[...]
    while let open = rest.range(of: "<\(name)>"), let close = rest.range(of: "</\(name)>", range: open.upperBound..<rest.endIndex) {
      found.append(unescape(String(rest[open.upperBound..<close.lowerBound])))
      rest = rest[close.upperBound...]
    }
    return found
  }

  private static func unescape(_ text: String) -> String {
    text.replacingOccurrences(of: "&lt;", with: "<").replacingOccurrences(of: "&gt;", with: ">")
      .replacingOccurrences(of: "&quot;", with: "\"").replacingOccurrences(of: "&apos;", with: "'")
      .replacingOccurrences(of: "&amp;", with: "&")
  }
}

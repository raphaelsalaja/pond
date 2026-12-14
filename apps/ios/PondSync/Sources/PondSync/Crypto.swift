import CryptoKit
import Foundation

/// The keys every sealed object and chunk id is made with, all derived from one Library key.
public struct LibraryKeys: Sendable {
  public let libraryKey: Data
  let chunkSealKey: SymmetricKey
  let chunkIdKey: SymmetricKey
  let logSealKey: SymmetricKey

  public init(libraryKey: Data) {
    self.libraryKey = libraryKey
    let input = SymmetricKey(data: libraryKey)
    func derive(_ purpose: String) -> SymmetricKey {
      HKDF<SHA256>.deriveKey(
        inputKeyMaterial: input,
        salt: Data(),
        info: Data("pond-sync/v1 \(purpose)".utf8),
        outputByteCount: 32
      )
    }
    chunkSealKey = derive("chunk-seal")
    chunkIdKey = derive("chunk-id")
    logSealKey = derive("log-seal")
  }
}

enum Crypto {
  static let wrapContext = "pond-sync/v1 library-key"

  /// AES-256-GCM. The box is `nonce (12) || ciphertext || tag (16)`, and `context` is the authenticated data.
  static func seal(
    _ key: SymmetricKey, _ plaintext: Data, context: String, nonce: Data? = nil
  ) throws -> Data {
    let chosen = try nonce.map { try AES.GCM.Nonce(data: $0) } ?? AES.GCM.Nonce()
    let box = try AES.GCM.seal(
      plaintext, using: key, nonce: chosen, authenticating: Data(context.utf8))
    guard let combined = box.combined else { throw SyncError.malformed("sealed box") }
    return combined
  }

  /// Throws `wrongSecret` when the box was sealed with another key or context, or was changed.
  static func open(_ key: SymmetricKey, _ box: Data, context: String) throws -> Data {
    guard box.count >= 28 else { throw SyncError.wrongSecret }
    do {
      let sealed = try AES.GCM.SealedBox(combined: box)
      return try AES.GCM.open(sealed, using: key, authenticating: Data(context.utf8))
    } catch {
      throw SyncError.wrongSecret
    }
  }

  /// Equal chunks get equal ids within one Library and unrelated ids across Libraries.
  static func chunkId(_ keys: LibraryKeys, _ chunk: Data) -> String {
    hex(Data(HMAC<SHA256>.authenticationCode(for: chunk, using: keys.chunkIdKey)))
  }

  static func sha256(_ data: Data) -> String { hex(Data(SHA256.hash(data: data))) }

  static func hex(_ data: Data) -> String {
    data.map { String(format: "%02x", $0) }.joined()
  }

  /// Recovery codes ignore case, dashes and spaces, and read O as 0 and I or L as 1. Both are compared as NFC.
  static func normalize(_ secret: String, kind: WrappedKey.Kind) -> String {
    let text: String
    switch kind {
    case .password:
      text = secret
    case .recovery:
      text = String(
        secret.uppercased().compactMap { character -> Character? in
          if character.isWhitespace || character == "-" { return nil }
          switch character {
          case "O": return "0"
          case "I", "L": return "1"
          default: return character
          }
        })
    }
    return text.precomposedStringWithCanonicalMapping
  }

  /// The same limits as `KdfParamsSchema` in `packages/sync`. `library.json` isn't sealed, so
  /// anyone who can write to the bucket could otherwise ask for any amount of memory.
  static func allows(_ params: KdfParams) -> Bool {
    let (cost, blockSize, parallelization) = (params.cost, params.blockSize, params.parallelization)
    return cost >= 1 << 10 && cost <= 1 << 20 && cost & (cost - 1) == 0
      && (1...16).contains(blockSize) && (1...4).contains(parallelization)
      && 128 * cost * blockSize <= 256 << 20
  }

  static func wrappingKey(_ secret: String, kind: WrappedKey.Kind, params: KdfParams) throws -> Data {
    guard params.algorithm == "scrypt", allows(params),
      let salt = Data(base64Encoded: params.salt)
    else {
      throw SyncError.malformed("key settings")
    }
    return try Scrypt.derive(
      password: Data(normalize(secret, kind: kind).utf8),
      salt: salt,
      cost: params.cost,
      blockSize: params.blockSize,
      parallelization: params.parallelization,
      length: 32
    )
  }

  /// Opens the Library key with the sync password or the recovery code.
  static func unwrap(_ wrapped: WrappedKey, secret: String) throws -> Data {
    let key = try wrappingKey(secret, kind: wrapped.kind, params: wrapped.kdf)
    guard let sealed = Data(base64Encoded: wrapped.sealed) else {
      throw SyncError.malformed("wrapped key")
    }
    return try open(SymmetricKey(data: key), sealed, context: wrapContext)
  }
}

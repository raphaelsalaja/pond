import CommonCrypto
import Foundation

/// scrypt as RFC 7914 defines it: PBKDF2-HMAC-SHA256 around ROMix with Salsa20/8.
/// CryptoKit has no scrypt, and the desktop app derives the password key with it.
enum Scrypt {
  static func derive(
    password: Data, salt: Data, cost: Int, blockSize: Int, parallelization: Int, length: Int
  ) throws -> Data {
    guard cost > 1, cost & (cost - 1) == 0, blockSize > 0, parallelization > 0 else {
      throw SyncError.malformed("scrypt settings")
    }
    let blockBytes = 128 * blockSize
    var blocks = try pbkdf2(password: password, salt: salt, length: parallelization * blockBytes)
    let words = 32 * blockSize
    var x = [UInt32](repeating: 0, count: words)
    var scratch = [UInt32](repeating: 0, count: words)
    var table = [UInt32](repeating: 0, count: words * cost)
    for index in 0..<parallelization {
      let start = index * blockBytes
      blocks.withUnsafeBytes { raw in
        for word in 0..<words {
          x[word] = raw.loadUnaligned(fromByteOffset: start + word * 4, as: UInt32.self).littleEndian
        }
      }
      romix(&x, &scratch, &table, cost: cost, blockSize: blockSize)
      blocks.withUnsafeMutableBytes { raw in
        for word in 0..<words {
          raw.storeBytes(of: x[word].littleEndian, toByteOffset: start + word * 4, as: UInt32.self)
        }
      }
    }
    return try pbkdf2(password: password, salt: blocks, length: length)
  }

  private static func pbkdf2(password: Data, salt: Data, length: Int) throws -> Data {
    var out = Data(count: length)
    let status = out.withUnsafeMutableBytes { outRaw in
      password.withUnsafeBytes { passwordRaw in
        salt.withUnsafeBytes { saltRaw in
          CCKeyDerivationPBKDF(
            CCPBKDFAlgorithm(kCCPBKDF2),
            passwordRaw.baseAddress?.assumingMemoryBound(to: CChar.self),
            password.count,
            saltRaw.baseAddress?.assumingMemoryBound(to: UInt8.self),
            salt.count,
            CCPseudoRandomAlgorithm(kCCPRFHmacAlgSHA256),
            1,
            outRaw.baseAddress?.assumingMemoryBound(to: UInt8.self),
            length
          )
        }
      }
    }
    guard status == kCCSuccess else { throw SyncError.malformed("scrypt") }
    return out
  }

  private static func romix(
    _ x: inout [UInt32], _ scratch: inout [UInt32], _ table: inout [UInt32], cost: Int, blockSize: Int
  ) {
    let words = 32 * blockSize
    x.withUnsafeMutableBufferPointer { xs in
      scratch.withUnsafeMutableBufferPointer { ys in
        table.withUnsafeMutableBufferPointer { vs in
          for index in 0..<cost {
            (vs.baseAddress! + index * words).update(from: xs.baseAddress!, count: words)
            blockMix(xs, ys, blockSize: blockSize)
          }
          for _ in 0..<cost {
            let j = Int(xs[words - 16]) & (cost - 1)
            let row = vs.baseAddress! + j * words
            for word in 0..<words { xs[word] ^= row[word] }
            blockMix(xs, ys, blockSize: blockSize)
          }
        }
      }
    }
  }

  /// Mixes `b` in place, using `y` as scratch. Even output blocks come first, then odd ones.
  private static func blockMix(
    _ b: UnsafeMutableBufferPointer<UInt32>, _ y: UnsafeMutableBufferPointer<UInt32>, blockSize: Int
  ) {
    var x = [UInt32](repeating: 0, count: 16)
    for word in 0..<16 { x[word] = b[(2 * blockSize - 1) * 16 + word] }
    for index in 0..<(2 * blockSize) {
      for word in 0..<16 { x[word] ^= b[index * 16 + word] }
      salsa8(&x)
      let target = (index % 2 == 0 ? index / 2 : blockSize + index / 2) * 16
      for word in 0..<16 { y[target + word] = x[word] }
    }
    b.baseAddress!.update(from: y.baseAddress!, count: 32 * blockSize)
  }

  private static func salsa8(_ block: inout [UInt32]) {
    var x = block
    @inline(__always) func rotate(_ value: UInt32, _ count: UInt32) -> UInt32 {
      (value << count) | (value >> (32 - count))
    }
    for _ in 0..<4 {
      x[4] ^= rotate(x[0] &+ x[12], 7); x[8] ^= rotate(x[4] &+ x[0], 9)
      x[12] ^= rotate(x[8] &+ x[4], 13); x[0] ^= rotate(x[12] &+ x[8], 18)
      x[9] ^= rotate(x[5] &+ x[1], 7); x[13] ^= rotate(x[9] &+ x[5], 9)
      x[1] ^= rotate(x[13] &+ x[9], 13); x[5] ^= rotate(x[1] &+ x[13], 18)
      x[14] ^= rotate(x[10] &+ x[6], 7); x[2] ^= rotate(x[14] &+ x[10], 9)
      x[6] ^= rotate(x[2] &+ x[14], 13); x[10] ^= rotate(x[6] &+ x[2], 18)
      x[3] ^= rotate(x[15] &+ x[11], 7); x[7] ^= rotate(x[3] &+ x[15], 9)
      x[11] ^= rotate(x[7] &+ x[3], 13); x[15] ^= rotate(x[11] &+ x[7], 18)
      x[1] ^= rotate(x[0] &+ x[3], 7); x[2] ^= rotate(x[1] &+ x[0], 9)
      x[3] ^= rotate(x[2] &+ x[1], 13); x[0] ^= rotate(x[3] &+ x[2], 18)
      x[6] ^= rotate(x[5] &+ x[4], 7); x[7] ^= rotate(x[6] &+ x[5], 9)
      x[4] ^= rotate(x[7] &+ x[6], 13); x[5] ^= rotate(x[4] &+ x[7], 18)
      x[11] ^= rotate(x[10] &+ x[9], 7); x[8] ^= rotate(x[11] &+ x[10], 9)
      x[9] ^= rotate(x[8] &+ x[11], 13); x[10] ^= rotate(x[9] &+ x[8], 18)
      x[12] ^= rotate(x[15] &+ x[14], 7); x[13] ^= rotate(x[12] &+ x[15], 9)
      x[14] ^= rotate(x[13] &+ x[12], 13); x[15] ^= rotate(x[14] &+ x[13], 18)
    }
    for index in 0..<16 { block[index] = block[index] &+ x[index] }
  }
}

import Foundation
import Testing

@testable import PondSync

@Test(.enabled(if: ProcessInfo.processInfo.environment["POND_SCRYPT_TIMING"] == "1"))
func scryptAtTheRealSettings() throws {
  let start = Date()
  _ = try Scrypt.derive(
    password: Data("pw".utf8), salt: Data(count: 16), cost: 1 << 17, blockSize: 8, parallelization: 1,
    length: 32)
  print("SCRYPT_MS", Int(Date().timeIntervalSince(start) * 1000))
}

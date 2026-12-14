import Foundation
import Testing

@testable import PondSync

@Suite struct CryptoTests {
  let vectors: [String: Any]

  init() throws { vectors = try loadJSON(vectorsFolder.appending(path: "v1.json")) }

  @Test func subkeysMatchTheVectors() throws {
    let keys = LibraryKeys(libraryKey: fromHex(vectors["libraryKey"] as! String))
    let subkeys = vectors["subkeys"] as! [String: String]
    #expect(hex(keys.chunkSealKey.data) == subkeys["chunkSeal"])
    #expect(hex(keys.chunkIdKey.data) == subkeys["chunkId"])
    #expect(hex(keys.logSealKey.data) == subkeys["logSeal"])
  }

  @Test func sealsAndOpensLikeTheVectors() throws {
    let keys = LibraryKeys(libraryKey: fromHex(vectors["libraryKey"] as! String))
    let seal = vectors["seal"] as! [String: String]
    let box = try Crypto.seal(
      keys.logSealKey, Data(seal["plaintext"]!.utf8), context: seal["context"]!,
      nonce: fromHex(seal["nonce"]!))
    #expect(hex(box) == seal["box"])
    let opened = try Crypto.open(keys.logSealKey, fromHex(seal["box"]!), context: seal["context"]!)
    #expect(String(decoding: opened, as: UTF8.self) == seal["plaintext"])
    #expect(throws: SyncError.wrongSecret) {
      try Crypto.open(keys.logSealKey, fromHex(seal["box"]!), context: "v1/devices/other/head")
    }
  }

  @Test func namesChunksLikeTheVectors() {
    let keys = LibraryKeys(libraryKey: fromHex(vectors["libraryKey"] as! String))
    let chunk = vectors["chunkId"] as! [String: String]
    #expect(Crypto.chunkId(keys, Data(chunk["plaintext"]!.utf8)) == chunk["id"])
  }

  @Test func derivesThePasswordKeyLikeTheVectors() throws {
    let scrypt = vectors["scrypt"] as! [String: Any]
    let kdf = try JSONDecoder().decode(
      KdfParams.self, from: JSONSerialization.data(withJSONObject: scrypt["kdf"]!))
    let key = try Crypto.wrappingKey(scrypt["password"] as! String, kind: .password, params: kdf)
    #expect(hex(key) == scrypt["key"] as? String)
  }

  /// RFC 7914 section 12.
  @Test func matchesTheScryptRFC() throws {
    let empty = try Scrypt.derive(
      password: Data(), salt: Data(), cost: 16, blockSize: 1, parallelization: 1, length: 64)
    #expect(
      hex(empty)
        == "77d6576238657b203b19ca42c18a0497f16b4844e3074ae8dfdffa3fede21442fcd0069ded0948f8326a753a0fc81f17e8d3e0fb2e0d3628cf35e20c38d18906"
    )
    let salted = try Scrypt.derive(
      password: Data("password".utf8), salt: Data("NaCl".utf8), cost: 1024, blockSize: 8,
      parallelization: 16, length: 64)
    #expect(
      hex(salted)
        == "fdbabe1c9d3472007856e7190d01e9fe7c6ad7cbc8237830e77376634b3731622eaf30d92e22a3886ff109279d9830dac727afb94a83ee6d8360cbdfa2cc0640"
    )
  }

  /// `library.json` isn't sealed, so its scrypt settings are checked before scrypt runs.
  @Test func refusesScryptSettingsPondWouldNeverWrite() throws {
    let fine = KdfParams(
      algorithm: "scrypt", salt: Data(count: 16).base64EncodedString(), cost: 1 << 17,
      blockSize: 8, parallelization: 1)
    #expect(Crypto.allows(fine))
    for change: (inout KdfParams) -> Void in [
      { $0.cost = 1 << 30 }, { $0.cost = 1000 }, { $0.cost = 16 }, { $0.blockSize = 1024 },
      { $0.parallelization = 64 }, { $0.cost = 1 << 20; $0.blockSize = 16 },
    ] {
      var params = fine
      change(&params)
      #expect(!Crypto.allows(params))
      #expect(throws: SyncError.malformed("key settings")) {
        try Crypto.wrappingKey("secret", kind: .password, params: params)
      }
    }
  }

  @Test func readsRecoveryCodesLoosely() {
    #expect(Crypto.normalize("m2mf-g0wq ilo", kind: .recovery) == "M2MFG0WQ110")
    #expect(Crypto.normalize("Café", kind: .password) == "Caf\u{E9}")
    #expect(Crypto.normalize("Cafe\u{301}", kind: .password) == "Caf\u{E9}")
  }

  @Test func mergesLikeTheVectors() throws {
    for item in vectors["merge"] as! [[String: Any]] {
      func value(_ key: String) throws -> JSON? {
        guard let raw = item[key], !(raw is NSNull) else { return nil }
        return try JSONDecoder().decode(
          JSON.self, from: JSONSerialization.data(withJSONObject: raw, options: .fragmentsAllowed))
      }
      let merged = JSONMerge.merge(
        base: try value("base"), ours: try value("ours")!, theirs: try value("theirs")!,
        oursWins: item["oursWins"] as! Bool)
      #expect(merged == (try value("result")), "\(item["name"] ?? "")")
    }
  }

  /// The "GET Bucket (List Objects)" example in AWS's Signature Version 4 documentation for S3.
  @Test func signsLikeAWSDocuments() {
    let settings = BucketSettings(
      endpoint: "", region: "us-east-1", bucket: "examplebucket",
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY")
    var parts = DateComponents()
    (parts.year, parts.month, parts.day) = (2013, 5, 24)
    parts.timeZone = TimeZone(identifier: "UTC")
    let date = Calendar(identifier: .gregorian).date(from: parts)!
    let signed = S3Store.sign(
      method: "GET", path: "/", query: "max-keys=2&prefix=J",
      headers: ["host": "examplebucket.s3.amazonaws.com"],
      payloadHash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      date: date, settings: settings)
    #expect(
      signed["authorization"]
        == "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7"
    )
  }
}

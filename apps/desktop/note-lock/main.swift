/**
 * Releases a Library Lock Key with Touch ID; see apps/desktop/src/main/core/note-lock/touch-id.ts.
 *
 * `seal` makes a Secure Enclave key that only this Mac can use, and only after
 * a Touch ID match with the fingerprints enrolled today, then wraps the
 * Library key to it. `open` asks for Touch ID and unwraps it. The record that
 * `seal` prints is useless without this Mac's Secure Enclave and a finger.
 *
 *   pond-note-lock available
 *   pond-note-lock seal <key id> <reason>   stdin: key (base64)   stdout: record (JSON)
 *   pond-note-lock open <key id> <reason>   stdin: record (JSON)  stdout: key (base64)
 */
import CryptoKit
import Foundation
import LocalAuthentication
import Security

/** Exit codes Pond reads; keep in step with touch-id.ts. */
enum Outcome: Int32 {
    case ok = 0
    case failed = 1
    case cancelled = 2
    case invalidated = 3
    case unavailable = 4
    case usage = 64
}

struct Record: Codable {
    var version: Int
    /** The Secure Enclave key, wrapped by this Mac's Secure Enclave. */
    var enclaveKey: String
    var ephemeralKey: String
    /** AES-GCM nonce, ciphertext and tag of the Library key. */
    var sealed: String
    /** Which fingerprints were enrolled; a change means Touch ID must be set up again. */
    var domainState: String
}

let recordVersion = 1

func finish(_ outcome: Outcome, _ message: String? = nil) -> Never {
    if let message { FileHandle.standardError.write(Data((message + "\n").utf8)) }
    exit(outcome.rawValue)
}

func readInput() -> Data {
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard let text = String(data: data, encoding: .utf8) else { finish(.usage, "input is not text") }
    return Data(text.trimmingCharacters(in: .whitespacesAndNewlines).utf8)
}

func wrappingKey(_ shared: SharedSecret, ephemeral: Data, keyId: String) -> SymmetricKey {
    shared.hkdfDerivedSymmetricKey(
        using: SHA256.self,
        salt: ephemeral,
        sharedInfo: Data("pond locked notes touch id v1 \(keyId)".utf8),
        outputByteCount: 32
    )
}

func context() -> LAContext {
    let context = LAContext()
    /** Pond's own Lock Password field is the fallback, so the sheet offers none. */
    context.localizedFallbackTitle = ""
    return context
}

func canUseTouchId(_ context: LAContext) -> Bool {
    var error: NSError?
    return SecureEnclave.isAvailable
        && context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &error)
}

/** Shows the Touch ID sheet and waits for it. */
func authenticate(_ context: LAContext, reason: String) {
    let done = DispatchSemaphore(value: 0)
    var failure: Error?
    context.evaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, localizedReason: reason) { ok, error in
        if !ok { failure = error ?? LAError(.authenticationFailed) }
        done.signal()
    }
    done.wait()
    guard let failure else { return }
    switch (failure as? LAError)?.code {
    case .userCancel, .appCancel, .systemCancel, .userFallback, .authenticationFailed:
        finish(.cancelled)
    case .biometryLockout, .biometryNotAvailable, .biometryNotEnrolled, .notInteractive:
        finish(.unavailable, failure.localizedDescription)
    default:
        finish(.failed, failure.localizedDescription)
    }
}

func seal(keyId: String, reason: String) -> Never {
    guard let key = Data(base64Encoded: readInput()), key.count == 32 else {
        finish(.usage, "expected a 32-byte key in base64")
    }
    let context = context()
    guard canUseTouchId(context) else { finish(.unavailable) }
    authenticate(context, reason: reason)
    guard let domainState = context.evaluatedPolicyDomainState else { finish(.unavailable) }
    var error: Unmanaged<CFError>?
    guard let access = SecAccessControlCreateWithFlags(
        nil,
        kSecAttrAccessibleWhenUnlockedThisDeviceOnly,
        [.privateKeyUsage, .biometryCurrentSet],
        &error
    ) else { finish(.failed, "couldn't create the access control") }
    do {
        let enclave = try SecureEnclave.P256.KeyAgreement.PrivateKey(
            accessControl: access,
            authenticationContext: context
        )
        let ephemeral = P256.KeyAgreement.PrivateKey()
        let shared = try ephemeral.sharedSecretFromKeyAgreement(with: enclave.publicKey)
        let ephemeralKey = ephemeral.publicKey.x963Representation
        let box = try AES.GCM.seal(
            key,
            using: wrappingKey(shared, ephemeral: ephemeralKey, keyId: keyId),
            authenticating: Data(keyId.utf8)
        )
        guard let sealed = box.combined else { finish(.failed, "couldn't seal the key") }
        let record = Record(
            version: recordVersion,
            enclaveKey: enclave.dataRepresentation.base64EncodedString(),
            ephemeralKey: ephemeralKey.base64EncodedString(),
            sealed: sealed.base64EncodedString(),
            domainState: domainState.base64EncodedString()
        )
        FileHandle.standardOutput.write(try JSONEncoder().encode(record))
        finish(.ok)
    } catch {
        finish(.failed, error.localizedDescription)
    }
}

func open(keyId: String, reason: String) -> Never {
    guard let record = try? JSONDecoder().decode(Record.self, from: readInput()),
          record.version == recordVersion,
          let enclaveKey = Data(base64Encoded: record.enclaveKey),
          let ephemeralKey = Data(base64Encoded: record.ephemeralKey),
          let sealed = Data(base64Encoded: record.sealed),
          let domainState = Data(base64Encoded: record.domainState)
    else { finish(.invalidated, "the Touch ID record is damaged") }
    let context = context()
    guard canUseTouchId(context) else { finish(.unavailable) }
    /** Fingerprints were added or removed since Touch ID was set up; the enclave key no longer opens. */
    guard context.evaluatedPolicyDomainState == domainState else { finish(.invalidated) }
    authenticate(context, reason: reason)
    let enclave: SecureEnclave.P256.KeyAgreement.PrivateKey
    let shared: SharedSecret
    do {
        enclave = try SecureEnclave.P256.KeyAgreement.PrivateKey(
            dataRepresentation: enclaveKey,
            authenticationContext: context
        )
        shared = try enclave.sharedSecretFromKeyAgreement(
            with: P256.KeyAgreement.PublicKey(x963Representation: ephemeralKey)
        )
    } catch {
        finish(.invalidated, error.localizedDescription)
    }
    do {
        let key = try AES.GCM.open(
            AES.GCM.SealedBox(combined: sealed),
            using: wrappingKey(shared, ephemeral: ephemeralKey, keyId: keyId),
            authenticating: Data(keyId.utf8)
        )
        FileHandle.standardOutput.write(Data(key.base64EncodedString().utf8))
        finish(.ok)
    } catch {
        finish(.invalidated, "the Touch ID record doesn't match this Library")
    }
}

let arguments = CommandLine.arguments
switch arguments.count > 1 ? arguments[1] : "" {
case "available":
    finish(canUseTouchId(context()) ? .ok : .unavailable)
case "seal" where arguments.count == 4:
    seal(keyId: arguments[2], reason: arguments[3])
case "open" where arguments.count == 4:
    open(keyId: arguments[2], reason: arguments[3])
default:
    finish(.usage, "usage: pond-note-lock available | seal <key id> <reason> | open <key id> <reason>")
}

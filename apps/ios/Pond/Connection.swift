import Foundation
import PondSync
import UIKit

/// Why connecting failed, worded like Settings → Sync on the desktop.
enum ConnectFailure: Error, Equatable {
  case keysRejected
  case noBucket
  case unreachable
  case bucketError
  case newerFormat
  case empty
  case wrongPassword
  case wrongRecoveryCode
  case brokenLog
  case notACode
  case staleCode
  case alreadyConnected
  case notALibrary
  case folderUnreadable
  case badEmail
  case tooSoon
  case codeWrong
  case codeExpired
  case tooManyAttempts
  case signedOut
  case planRequired
  case quotaExceeded
  case pondSyncEmpty
  case pondSyncUnreachable
  case pondSyncError

  var message: String {
    switch self {
    case .keysRejected: "The bucket turned down these keys. Check the access key and secret."
    case .noBucket: "There's no bucket with that name. Check the name and endpoint."
    case .unreachable: "Couldn't reach the bucket. Check the endpoint and your connection."
    case .bucketError: "The bucket returned an error. Check its settings and try again."
    case .newerFormat: "A newer version of Pond synced this bucket. Update Pond to use it."
    case .empty: "This bucket holds no Library yet. Turn on sync in Pond on your computer first."
    case .wrongPassword: "That sync password doesn't open this Library. Check it, or use the recovery code."
    case .wrongRecoveryCode: "That recovery code doesn't open this Library. Check it and try again."
    case .notACode: "That isn't a Pond code. Scan the code in Settings → Sync in Pond on your computer."
    case .staleCode: "This code is for another Library, or it's out of date. Show a new code on your computer and scan it again."
    case .alreadyConnected: "This iPhone already has a Library. Disconnect it in Settings first, then scan the code again."
    case .notALibrary: "That folder isn't a Pond Library. Pick the folder whose name ends in .pond."
    case .folderUnreadable: "Pond can't open that folder. Pick it again, or check that iCloud Drive is on."
    case .badEmail: "Enter an email address like name@example.com."
    case .tooSoon: "Wait a few seconds, then send a new code."
    case .codeWrong: "That code doesn't match. Check the email and try again."
    case .codeExpired: "That code has expired. Send a new one."
    case .tooManyAttempts: "That code was tried too many times. Send a new one."
    case .signedOut: "Sign in to Pond Sync again."
    case .planRequired: "Your Pond Sync trial has ended. Subscribe in Settings → Sync in Pond on your computer to keep syncing."
    case .quotaExceeded: "Your Pond Sync storage is full. Delete a Library from Pond Sync, or contact Pond."
    case .pondSyncEmpty: "Pond Sync holds no Library for this account yet. Turn on Pond Sync in Settings → Sync in Pond on your computer first."
    case .pondSyncUnreachable: "Couldn't reach Pond Sync. Check your connection."
    case .pondSyncError: "Pond Sync didn't answer. Try again in a moment."
    case .brokenLog:
      "Some changes in the bucket are older than the ones after them, so Pond stopped reading them. Check whether the bucket was restored from an older copy."
    }
  }

  /// Pond Sync answers with its own error codes, which come first; the rest read as a bucket's.
  init(_ error: Error, kind: WrappedKey.Kind = .password, pondSync: Bool = false) {
    if case .bucket(_, let code, _)? = error as? SyncError, let failure = Self.pondSyncCodes[code] {
      self = failure
      return
    }
    if pondSync {
      switch error as? SyncError {
      case .wrongSecret?: self = kind == .password ? .wrongPassword : .wrongRecoveryCode
      case .unsupportedFormat?: self = .newerFormat
      case .noLibrary?: self = .pondSyncEmpty
      case .brokenLog?: self = .brokenLog
      case .unreachable?: self = .pondSyncUnreachable
      default: self = .pondSyncError
      }
      return
    }
    switch error as? SyncError {
    case .wrongSecret?: self = kind == .password ? .wrongPassword : .wrongRecoveryCode
    case .unsupportedFormat?: self = .newerFormat
    case .noLibrary?: self = .empty
    case .brokenLog?: self = .brokenLog
    case .unreachable?: self = .unreachable
    case .bucket(let status, let code, _)?:
      if code == "NoSuchBucket" {
        self = .noBucket
      } else if status == 401 || status == 403 || code.contains("AccessKey") || code == "SignatureDoesNotMatch" {
        self = .keysRejected
      } else {
        self = .bucketError
      }
    default: self = .bucketError
    }
  }
}

extension ConnectFailure {
  static let pondSyncCodes: [String: ConnectFailure] = [
    "bad_request": .badEmail,
    "too_soon": .tooSoon,
    "code_wrong": .codeWrong,
    "code_expired": .codeExpired,
    "too_many_attempts": .tooManyAttempts,
    "signed_out": .signedOut,
    "plan_required": .planRequired,
    "quota_exceeded": .quotaExceeded,
  ]
}

enum Connection {
  /// Checks the bucket holds a synced Library this version can read, and returns how it's unlocked.
  static func check(_ bucket: BucketSettings) async throws(ConnectFailure) -> LibraryManifest {
    do {
      guard let manifest = try await RemoteLibrary.manifest(S3Store(settings: bucket)) else {
        throw ConnectFailure.empty
      }
      return manifest
    } catch let failure as ConnectFailure {
      throw failure
    } catch {
      throw ConnectFailure(error)
    }
  }

  /// Opens the Library a scanned code names, with nothing to type.
  static func pair(_ pairing: Pairing) async throws(ConnectFailure) -> SavedLibrary {
    do {
      let opened = try await RemoteLibrary.open(S3Store(settings: pairing.bucket), pairing: pairing)
      return SavedLibrary(place: .bucket(pairing.bucket), libraryKey: opened.keys.libraryKey, manifest: opened.manifest)
    } catch SyncError.wrongSecret {
      throw .staleCode
    } catch {
      throw ConnectFailure(error)
    }
  }

  static func unlock(
    _ place: LibraryPlace, secret: String, kind: WrappedKey.Kind
  ) async throws(ConnectFailure) -> SavedLibrary {
    do {
      let opened = try await RemoteLibrary.open(place.store, secret: secret, kind: kind)
      return SavedLibrary(place: place, libraryKey: opened.keys.libraryKey, manifest: opened.manifest)
    } catch {
      if case .pondSync = place { throw ConnectFailure(error, kind: kind, pondSync: true) }
      throw ConnectFailure(error, kind: kind)
    }
  }

  /// The server Pond Sync is at. A launch argument such as `-PondSyncURL http://localhost:8787`
  /// points the app at a server on this Mac for testing.
  static var pondSyncServer: String {
    UserDefaults.standard.string(forKey: "PondSyncURL") ?? PondSyncService.url
  }

  static func requestCode(email: String) async throws(ConnectFailure) {
    do {
      try await PondSyncClient(server: pondSyncServer).requestCode(email: email)
    } catch {
      throw ConnectFailure(error, pondSync: true)
    }
  }

  static func signIn(email: String, code: String) async throws(ConnectFailure) -> (token: String, email: String) {
    do {
      return try await PondSyncClient(server: pondSyncServer).signIn(
        email: email, code: code, device: UIDevice.current.name)
    } catch {
      throw ConnectFailure(error, pondSync: true)
    }
  }

  static func libraries(token: String) async throws(ConnectFailure) -> [PondSyncLibrary] {
    do {
      return try await PondSyncClient(server: pondSyncServer, token: token).libraries()
    } catch {
      throw ConnectFailure(error, pondSync: true)
    }
  }
}

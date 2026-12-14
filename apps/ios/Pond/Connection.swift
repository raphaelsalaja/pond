import Foundation
import PondSync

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
    case .brokenLog:
      "Some changes in the bucket are older than the ones after them, so Pond stopped reading them. Check whether the bucket was restored from an older copy."
    }
  }

  init(_ error: Error, kind: WrappedKey.Kind = .password) {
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
      return SavedLibrary(bucket: pairing.bucket, libraryKey: opened.keys.libraryKey, manifest: opened.manifest)
    } catch SyncError.wrongSecret {
      throw .staleCode
    } catch {
      throw ConnectFailure(error)
    }
  }

  static func unlock(
    _ bucket: BucketSettings, secret: String, kind: WrappedKey.Kind
  ) async throws(ConnectFailure) -> SavedLibrary {
    do {
      let opened = try await RemoteLibrary.open(S3Store(settings: bucket), secret: secret, kind: kind)
      return SavedLibrary(bucket: bucket, libraryKey: opened.keys.libraryKey, manifest: opened.manifest)
    } catch {
      throw ConnectFailure(error, kind: kind)
    }
  }
}

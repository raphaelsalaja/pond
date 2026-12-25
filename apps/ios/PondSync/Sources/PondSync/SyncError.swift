import Foundation

public enum SyncError: Error, Equatable, Sendable {
  /// The password or recovery code doesn't open this Library, or a sealed object was changed.
  case wrongSecret
  /// The Library was synced in a newer format. Update Pond to open it.
  case unsupportedFormat(Int)
  /// The bucket holds no synced Library.
  case noLibrary
  /// An object the Library points to is missing from the bucket.
  case missingObject(String)
  /// A device's log doesn't chain to its head, as when an old copy of a batch was put back.
  case brokenLog(String)
  /// An object didn't decode as the format says it should.
  case malformed(String)
  /// The bucket answered with an error.
  case bucket(status: Int, code: String, message: String)
  /// The bucket couldn't be reached.
  case unreachable(String)

  /// Whether nothing else can be read either: the connection dropped, or the bucket is refusing or failing.
  static func stopsReading(_ error: any Error) -> Bool {
    switch error {
    case SyncError.unreachable, is CancellationError: true
    case SyncError.bucket(let status, _, _): status == 401 || status == 429 || status >= 500
    default: false
    }
  }
}

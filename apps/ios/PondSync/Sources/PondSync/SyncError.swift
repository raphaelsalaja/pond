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
}

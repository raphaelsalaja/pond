import PondSync
import XCTest

@testable import Pond

final class BucketFormTests: XCTestCase {
  func testShowsEachMissingFieldAfterSubmit() {
    var form = BucketForm()
    XCTAssertNil(form.missing(.bucket))
    form.submitted = true
    XCTAssertEqual(form.missing(.bucket), "Enter the bucket's name.")
    XCTAssertEqual(form.missing(.accessKeyId), "Enter the access key ID.")
    XCTAssertNil(form.missing(.region))
    XCTAssertNil(form.settings)
  }

  func testTrimsWhatItSends() {
    var form = BucketForm()
    form.endpoint = " https://abc.r2.cloudflarestorage.com "
    form.bucket = "pond "
    form.accessKeyId = "key"
    form.secretAccessKey = "secret\n"
    let settings = form.settings
    XCTAssertEqual(settings?.endpoint, "https://abc.r2.cloudflarestorage.com")
    XCTAssertEqual(settings?.bucket, "pond")
    XCTAssertEqual(settings?.secretAccessKey, "secret")
  }
}

final class FileCacheTests: XCTestCase {
  func testDropsTheLeastRecentlyUsedPastItsLimit() async throws {
    let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: folder) }
    let cache = FileCache(folder: folder, limit: 25)
    _ = try await cache.store(Data(count: 10), sha256: "a", name: "a.png")
    try await Task.sleep(for: .milliseconds(20))
    _ = try await cache.store(Data(count: 10), sha256: "b", name: "b.png")
    try await Task.sleep(for: .milliseconds(20))
    _ = await cache.cached(sha256: "a", name: "a.png")
    try await Task.sleep(for: .milliseconds(20))
    _ = try await cache.store(Data(count: 10), sha256: "c", name: "c.png")
    let a = await cache.cached(sha256: "a", name: "a.png")
    let b = await cache.cached(sha256: "b", name: "b.png")
    XCTAssertNotNil(a)
    XCTAssertNil(b)
  }
}

final class ConnectFailureTests: XCTestCase {
  func testMapsBucketErrorsToTheDesktopWording() {
    XCTAssertEqual(
      ConnectFailure(SyncError.bucket(status: 404, code: "NoSuchBucket", message: "")), .noBucket)
    XCTAssertEqual(
      ConnectFailure(SyncError.bucket(status: 403, code: "AccessDenied", message: "")), .keysRejected)
    XCTAssertEqual(ConnectFailure(SyncError.wrongSecret, kind: .recovery), .wrongRecoveryCode)
    XCTAssertEqual(ConnectFailure(SyncError.brokenLog("v1/devices/a/log/0000000002")), .brokenLog)
  }
}

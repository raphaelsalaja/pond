// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "PondSync",
  platforms: [.iOS(.v18), .macOS(.v15)],
  products: [
    .library(name: "PondSync", targets: ["PondSync"])
  ],
  targets: [
    .target(
      name: "PondSync",
      // scrypt at its real settings takes seconds unoptimized, so Debug builds optimize this package too.
      swiftSettings: [.unsafeFlags(["-O"], .when(configuration: .debug))],
      linkerSettings: [.linkedLibrary("sqlite3")]
    ),
    .testTarget(name: "PondSyncTests", dependencies: ["PondSync"]),
  ]
)

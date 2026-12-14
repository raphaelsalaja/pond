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
      linkerSettings: [.linkedLibrary("sqlite3")]
    ),
    .testTarget(name: "PondSyncTests", dependencies: ["PondSync"]),
  ]
)

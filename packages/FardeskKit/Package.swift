// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "FardeskKit",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "FardeskModels", targets: ["FardeskModels"]),
        .library(name: "FardeskClient", targets: ["FardeskClient"]),
        .library(name: "FardeskDemo", targets: ["FardeskDemo"]),
        .library(name: "FardeskStore", targets: ["FardeskStore"]),
        .library(name: "FardeskSearch", targets: ["FardeskSearch"]),
        .library(name: "FardeskCLICore", targets: ["FardeskCLICore"]),
        .executable(name: "fardesk", targets: ["fardesk"]),
    ],
    dependencies: [
        .package(url: "https://github.com/apple/swift-argument-parser", from: "1.5.0"),
        // The chat search on the phone: SQLite FTS5 (the system library) through GRDB, MIT. Pinned on purpose.
        .package(url: "https://github.com/groue/GRDB.swift", exact: "7.12.0"),
    ],
    targets: [
        .target(name: "FardeskModels"),
        .target(name: "FardeskClient", dependencies: ["FardeskModels"]),
        .target(
            name: "FardeskDemo",
            dependencies: ["FardeskModels", "FardeskClient"],
            resources: [.copy("Resources/Demo")]
        ),
        .target(name: "FardeskStore", dependencies: ["FardeskModels", "FardeskClient", "FardeskDemo"]),
        .target(
            name: "FardeskSearch",
            dependencies: ["FardeskStore", "FardeskModels", .product(name: "GRDB", package: "GRDB.swift")]
        ),
        .target(
            name: "FardeskCLICore",
            dependencies: [
                "FardeskStore", "FardeskModels", "FardeskClient",
                .product(name: "ArgumentParser", package: "swift-argument-parser"),
            ]
        ),
        .executableTarget(name: "fardesk", dependencies: ["FardeskCLICore"]),
        .target(
            name: "FardeskFixtures",
            dependencies: ["FardeskModels", "FardeskStore", "FardeskClient", "FardeskDemo", "FardeskTestDaemon"],
            path: "Tests/FardeskFixtures"
        ),
        .target(name: "FardeskTestDaemon", dependencies: ["FardeskModels", "FardeskClient"], path: "Tests/FardeskTestDaemon"),
        .testTarget(name: "FardeskModelsTests", dependencies: ["FardeskModels"]),
        .testTarget(name: "FardeskDemoTests", dependencies: ["FardeskDemo", "FardeskClient", "FardeskModels"]),
        .testTarget(
            name: "FardeskClientTests",
            dependencies: ["FardeskClient", "FardeskModels", "FardeskFixtures", "FardeskTestDaemon"]
        ),
        .testTarget(
            name: "FardeskStoreTests",
            dependencies: [
                "FardeskStore", "FardeskModels", "FardeskClient", "FardeskDemo", "FardeskFixtures", "FardeskTestDaemon",
            ]
        ),
        .testTarget(
            name: "FardeskSearchTests",
            dependencies: [
                "FardeskSearch", "FardeskStore", "FardeskModels", "FardeskDemo", "FardeskFixtures",
                .product(name: "GRDB", package: "GRDB.swift"),
            ]
        ),
        .testTarget(
            name: "FardeskCLICoreTests",
            dependencies: [
                "FardeskCLICore", "FardeskStore", "FardeskModels", "FardeskClient", "FardeskFixtures",
                "FardeskTestDaemon",
            ]
        ),
    ],
    swiftLanguageModes: [.v6]
)

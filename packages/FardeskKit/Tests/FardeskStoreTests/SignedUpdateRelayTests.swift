import CryptoKit
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A publisher key made at test time (Ed25519 through CryptoKit), signing exactly what the release does: the statement
/// and the signature document of public/docs/RELEASE-SIGNING.md (daemon/fardeskd/src/update/signature.ts).
private struct TestPublisher {
    let key = Curve25519.Signing.PrivateKey()

    var publicLine: String { "ed25519:" + key.publicKey.rawRepresentation.base64EncodedString() }

    func sign(_ package: Data, version: String) throws -> Data {
        let sha256 = hex(SHA256.hash(data: package))
        let statement = Data("fardesk-release-v1\nversion \(version)\nsha256 \(sha256)\n".utf8)
        let document = [
            "format": "fardesk-release-v1", "version": version, "sha256": sha256,
            "keyId": String(hex(SHA256.hash(data: key.publicKey.rawRepresentation)).prefix(16)),
            "signature": try key.signature(for: statement).base64EncodedString(),
        ]
        return try JSONSerialization.data(withJSONObject: document, options: [.sortedKeys, .withoutEscapingSlashes])
    }

    private func hex(_ digest: SHA256.Digest) -> String { digest.map { String(format: "%02x", $0) }.joined() }
}

/// A release package laid out like the real one (package.json and install-local.sh at its root), packed by tar.
private func releasePackage(version: String) async throws -> Data {
    let folder = try makeTemporaryDirectory()
    let content = folder.appending(path: "content", directoryHint: .isDirectory)
    try FileManager.default.createDirectory(at: content, withIntermediateDirectories: true)
    try Data(#"{"name":"fardeskd","version":"\#(version)"}"#.utf8).write(to: content.appending(path: "package.json"))
    try Data("#!/bin/sh\nexit 1\n".utf8).write(to: content.appending(path: "install-local.sh"))
    let tarball = folder.appending(path: "release.tgz")
    let packed = try await RunningProcess.run("tar", ["-czf", tarball.path, "-C", content.path, "."], environment: ["COPYFILE_DISABLE": "1"])
    try #require(packed.status == 0, "tar failed: \(packed.error)")
    return try Data(contentsOf: tarball)
}

/// **Update all** without a hub, with signatures: the app takes the holder's signature (`GET /v1/update/signature`) along
/// to each older machine in `X-Fardesk-Package-Signature`, base64 of the document's exact text.
@MainActor
struct SignedUpdateRelayTests {
    @Test func theRelaySendsTheHoldersSignatureAsBase64OfItsTextAndAnOlderReceiverStillInstalls() async throws {
        let package = Data((0..<2_000).map { UInt8($0 % 241) })
        let signature = Data(#"{"format":"fardesk-release-v1","version":"4.3.0"}"#.utf8)
        try await StoreSandbox.with { sandbox in
            let holder = try UpdateServer(version: "4.3.0", package: package, signature: signature)
            // An older receiver knows no signatures: it ignores the header and installs as before.
            let older = try UpdateServer(version: "4.2.0", outcome: .becomesNewer("4.3.0"))
            for server in [holder, older] { try await server.start() }
            defer { [holder, older].forEach { $0.stop() } }
            let rig = try await makeUpdateRig(sandbox, [
                UpdateRigMachine(name: "Holder", url: holder.url, version: "4.3.0"), UpdateRigMachine(name: "Older", url: older.url, version: "4.2.0"),
            ])
            await rig.model.updateAll()
            let sent = try #require(older.posted.first)
            #expect(sent.body == package)
            #expect(sent.signature == signature.base64EncodedString())
            #expect(rig.model.machineUpdates[try #require(rig.ids["Older"])] == .updated(version: "4.3.0"))
        }
    }
}

/// The same relay to a REAL daemon that trusts a test key (`update.trustedKeys`): it checks the signature the app brought
/// before it writes a byte, and its refusal reaches the app as that machine's failure, in the daemon's own words. The
/// package is version 0.0.1, so even a package whose signature verifies stops at the version check and no installer runs.
@Suite(.enabled(if: DaemonCapabilities.isCurrentBuild, DaemonCapabilities.newerThanPreviousReleaseReason))
@MainActor
struct SignedUpdateRelayDaemonTests {
    private let publisher = TestPublisher()

    /// Relays `package` (with `signature` from the holder, none when nil) to a real daemon trusting `publisher`; the receiver's failure message.
    private func relay(_ package: Data, signature: Data?) async throws -> String {
        let trust: [String: any Sendable] = ["update": ["trustedKeys": [publisher.publicLine]]]
        return try await StoreSandbox.with { sandbox in
            try await TestDaemon.with(sessions: [], configOverrides: trust) { daemon in
                let holder = try UpdateServer(version: "4.99.0", package: package, signature: signature)
                try await holder.start()
                defer { holder.stop() }
                let rig = try await makeUpdateRig(sandbox, [
                    UpdateRigMachine(name: "Holder", url: holder.url, version: "4.99.0"),
                    UpdateRigMachine(name: "Receiver", url: daemon.url, token: TestDaemon.token, version: "4.0.0"),
                ])
                await rig.model.updateAll()
                guard case .failed(let message)? = rig.model.machineUpdates[try #require(rig.ids["Receiver"])] else {
                    Issue.record("the receiver must refuse this package")
                    return ""
                }
                return message
            }
        }
    }

    @Test func aSignatureByTheTrustedKeyPassesTheCheck() async throws {
        let package = try await releasePackage(version: "0.0.1")
        let message = try await relay(package, signature: try publisher.sign(package, version: "0.0.1"))
        // Past the signature: the receiver got to the version inside the package.
        #expect(message.contains("the package is version 0.0.1, which is not newer than the running version"))
    }

    @Test func aSignatureByAnotherKeyIsRefusedWithTheReceiversReason() async throws {
        let package = try await releasePackage(version: "0.0.1")
        let message = try await relay(package, signature: try TestPublisher().sign(package, version: "0.0.1"))
        #expect(message.contains("which this machine does not trust"))
    }

    @Test func aHolderWithoutASignatureLeadsToAPlainRefusal() async throws {
        let package = try await releasePackage(version: "0.0.1")
        let message = try await relay(package, signature: nil)
        #expect(message.contains("this machine installs only signed release packages, and this package came without a signature"))
    }
}

import FardeskFixtures
import FardeskTestDaemon
import Foundation
import Testing

/// The test support leaves no folder in /tmp (#370): a test daemon removes its folder (config, state, audit log, Claude
/// home) when it stops, and a store sandbox removes its folder at the end of its scope, also when the body throws.
struct TempFolderCleanupTests {
    private struct Probe: Error {}

    private func exists(_ url: URL) -> Bool { FileManager.default.fileExists(atPath: url.path) }

    @Test func aStoppedTestDaemonLeavesNoFolder() async throws {
        let root = try await TestDaemon.with { daemon in
            #expect(exists(daemon.stateDirectory) && exists(daemon.configURL), "the daemon works in its folder while it runs")
            return daemon.root
        }
        #expect(!exists(root))
    }

    @Test func aSandboxLeavesNoFolderAlsoWhenItsBodyThrows() async throws {
        let root = try await StoreSandbox.with { sandbox in
            try Data("x".utf8).write(to: sandbox.tokenFileURL)
            return sandbox.root
        }
        #expect(!exists(root))

        var thrownRoot: URL?
        do {
            _ = try await StoreSandbox.with { sandbox -> Bool in
                thrownRoot = sandbox.root
                throw Probe()
            }
            Issue.record("the body's error did not come through")
        } catch is Probe {}
        let seen = try #require(thrownRoot)
        #expect(!exists(seen))
    }
}

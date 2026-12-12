import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #398: a pairing writes the machine list (the file and its Keychain copy) before it says ready. Before, it only
/// queued the list on the cache writer, and a start that read before the late write took the new login for an orphaned
/// one and wiped it. The writer waits a minute here, so only a write made by the pairing itself is on disk.
@MainActor
struct PairingWritesListTests {
    private static let lateWrite: TimeInterval = 60

    private func model(_ sandbox: StoreSandbox) -> AppModel {
        AppModel(configuration: sandbox.configuration(cacheWriteDelay: Self.lateWrite))
    }

    /// A folder with a file in it where the list file goes: renaming the written list over it fails.
    private func blockListFile(_ sandbox: StoreSandbox) throws {
        let folder = sandbox.machinesFile.url
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try Data("x".utf8).write(to: folder.appending(path: "keep"))
    }

    /// Many chat files waiting on the writer: the background flush that a ready app starts writes them first and the
    /// list last, so a list that only rides on that flush is not on disk yet when the pairing returns (in the gate runs
    /// a busy machine did the same; alone the flush won the race and the bug hid).
    private func busyWriter(_ app: AppModel) {
        let feed = FeedSnapshot(activities: [], nextBefore: nil)
        let machineID = UUID()
        for index in 0..<2000 { app.cacheWriter.saveFeed(feed, machineID: machineID, sessionID: "s\(index)") }
    }

    @Test func aPairedMachineIsOnDiskWhenPairReturnsAndAStartRightAfterIsReady() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let app = model(sandbox)
                await app.start()
                busyWriter(app)
                await app.pair(link: try await PairingLinks.make(for: daemon, name: "box"))
                #expect(app.phase == .ready && app.loginError == nil)
                #expect(try sandbox.machinesFile.load().endpoints.map(\.name) == ["box"], "no stop, no flush: the pairing wrote it")
                #expect(try sandbox.machineMirror.load()?.endpoints.map(\.name) == ["box"], "the Keychain copy too")

                let second = model(sandbox)
                await second.start()
                #expect(second.phase == .ready, "a start right after the pairing keeps the login")
                #expect(try sandbox.keychainTokens.hasAnyToken())
                second.stop()
                app.stop()
            }
        }
    }

    @Test func aHubIsOnDiskWhenPairReturns() async throws {
        try await HubRig.with { rig in
            try await StoreSandbox.with { sandbox in
                let app = model(sandbox)
                await app.start()
                await app.pair(link: try await PairingLinks.make(for: rig.hub, name: HubRig.hubName, hub: true))
                #expect(app.phase == .ready && app.loginError == nil)
                #expect(try sandbox.machinesFile.load().hub?.url == rig.hub.url, "no stop, no flush: the pairing wrote it")
                #expect(try sandbox.machineMirror.load()?.hub?.url == rig.hub.url, "the Keychain copy too")
                app.stop()
            }
        }
    }

    @Test func aListThatCannotBeWrittenFailsThePairingAndTakesTheLoginBack() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let app = model(sandbox)
                await app.start()
                try blockListFile(sandbox)
                let outcome = await app.pair(link: try await PairingLinks.make(for: daemon, name: "box"))
                let failure = try #require(outcome.failure)
                #expect(failure.hasPrefix("Pairing failed: this device could not save the machine list"), "\(failure)")
                #expect(app.phase == .loggedOut)
                #expect(app.machines.endpoints.isEmpty)
                #expect(try !sandbox.keychainTokens.hasAnyToken(), "the login saved for it is removed again")
                app.stop()
            }
        }
    }

    @Test func aHubListThatCannotBeWrittenFailsThePairingAndTakesTheLoginBack() async throws {
        try await HubRig.with { rig in
            try await StoreSandbox.with { sandbox in
                let app = model(sandbox)
                await app.start()
                try blockListFile(sandbox)
                let outcome = await app.pair(link: try await PairingLinks.make(for: rig.hub, name: HubRig.hubName, hub: true))
                let failure = try #require(outcome.failure)
                #expect(failure.contains("could not save the machine list"), "\(failure)")
                #expect(!app.isHubMode)
                #expect(try !sandbox.keychainTokens.hasAnyToken(), "the login saved for it is removed again")
                app.stop()
            }
        }
    }

    /// The same late write could bring a forgotten machine back: its login and chats were gone at once, the list that
    /// still named it stayed on disk until the writer's quiet time.
    @Test func aForgottenMachineIsOffTheListOnDiskAtOnce() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let endpoint = try sandbox.pair(daemon, name: "box")
                let app = model(sandbox)
                await app.start()
                #expect(app.phase == .ready)
                app.removeMachine(id: endpoint.id)
                #expect(try sandbox.machinesFile.load().endpoints.isEmpty, "no stop, no flush: the removal wrote it")
                #expect(try sandbox.machineMirror.load()?.endpoints.isEmpty ?? true, "the Keychain copy too")
                app.stop()
            }
        }
    }
}

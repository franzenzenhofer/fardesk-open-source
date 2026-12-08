import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Deleting the app keeps the Keychain (tokens, the copy of the machine list) and loses the files: the app must come
/// back with its computers, or with the onboarding, never with a list that waits forever.
@MainActor
struct ReinstallTests {
    /// What deleting the app does: the files go, the Keychain stays.
    private static func deleteTheAppFiles(_ sandbox: StoreSandbox) throws {
        try FileManager.default.removeItem(at: sandbox.machinesFile.url)
        try? FileManager.default.removeItem(at: sandbox.cache.directory)
    }

    @Test func reinstallWithMirrorRestoresEveryMachine() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (first, endpoint) = try await readyModel(daemon, sandbox)
                #expect(try sandbox.machineMirror.load()?.endpoints == [endpoint], "start keeps the Keychain copy up to date")
                first.stop()
                first.cacheWriter.flush()
                try Self.deleteTheAppFiles(sandbox)

                let second = AppModel(configuration: sandbox.configuration())
                await second.start()
                #expect(second.phase == .ready)
                #expect(second.machines.endpoints == [endpoint])
                #expect(try sandbox.machinesFile.load().endpoints == [endpoint], "the list is back on disk too")
                let online = try await waitUntil { await MainActor.run { (try? second.state.machine(id: endpoint.id))?.isOnline == true } }
                #expect(online, "the old token still opens the machine, no scan needed")
                second.stop()
            }
        }
    }

    @Test func reinstallWithTokensButNoMirrorShowsOnboardingAndDeletesTokens() async throws {
        try await StoreSandbox.with { sandbox in
            try sandbox.keychainTokens.save("orphan", UUID())
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            #expect(model.phase == .loggedOut)
            #expect(model.needsOnboarding)
            #expect(model.loginError == nil)
            let anyToken = try sandbox.keychainTokens.hasAnyToken()
            #expect(!anyToken, "the orphaned login is gone")
        }
    }

    @Test func resetDeletesTheMirror() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, _) = try await readyModel(daemon, sandbox)
                #expect(try sandbox.machineMirror.load() != nil)
                await model.resetFardesk(apnsToken: nil, settings: SavedSettings(defaults: .standard, domain: "fardesk.tests.\(UUID().uuidString)"))
                #expect(try sandbox.machineMirror.load() == nil)
                #expect(model.needsOnboarding)
            }
        }
    }

    @Test func hubModeRestoresTheHub() async throws {
        try await HubRig.with { rig in
            try await StoreSandbox.with { sandbox in
                let first = AppModel(configuration: sandbox.configuration())
                await first.start()
                await first.pair(link: try await PairingLinks.make(for: rig.hub, name: HubRig.hubName, hub: true))
                #expect(first.isHubMode)
                first.cacheWriter.flush()
                #expect(try sandbox.machineMirror.load()?.hub?.url == rig.hub.url)
                first.stop()
                try Self.deleteTheAppFiles(sandbox)

                let second = AppModel(configuration: sandbox.configuration())
                await second.start()
                #expect(second.isHubMode)
                #expect(second.phase == .ready)
                #expect(second.machines.hub?.url == rig.hub.url)
                second.stop()
            }
        }
    }

    @Test func peersTheAppDoesNotHaveAreKeptByHostAndDismissed() async throws {
        try await StoreSandbox.with { sandbox in
            let studio = MachineEndpoint(name: "Studio", url: try #require(URL(string: "http://100.64.0.5:7749")))
            try sandbox.machinesFile.save(MachineList(endpoints: [studio]))
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            model.notePeers([
                Peer(name: "Studio", url: try #require(URL(string: "http://100.64.0.5:7749"))),
                Peer(name: "Laptop", url: try #require(URL(string: "http://100.64.0.6:7749"))),
            ])
            #expect(model.missingPeerNames == ["Laptop"])
            model.dismissUnpairedPeers()
            #expect(model.missingPeerNames.isEmpty)
        }
    }
}

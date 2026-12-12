import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A wipe push removes only what belongs to the machine that sent it, never every pairing.
@MainActor
struct WipeSenderTests {
    /// Loopback ports where nothing listens: a started model connects to every listed machine with its token, and a
    /// tailnet address could belong to a real machine of the person running the tests.
    private static let studioURL = "http://127.0.0.1:9"
    private static let laptopURL = "http://127.0.0.1:10"

    private static func twoMachines(_ sandbox: StoreSandbox) throws -> (MachineEndpoint, MachineEndpoint) {
        let studio = MachineEndpoint(name: "Studio", url: try #require(URL(string: Self.studioURL)))
        let laptop = MachineEndpoint(name: "Laptop", url: try #require(URL(string: Self.laptopURL)))
        try sandbox.machinesFile.save(MachineList(endpoints: [studio, laptop]))
        try sandbox.keychainTokens.save("a", studio.id)
        try sandbox.keychainTokens.save("b", laptop.id)
        return (studio, laptop)
    }

    /// A started model with one direct machine, "Studio".
    private static func startedWithOneMachine(_ sandbox: StoreSandbox) async throws -> AppModel {
        let studio = MachineEndpoint(name: "Studio", url: try #require(URL(string: Self.studioURL)))
        try sandbox.machinesFile.save(MachineList(endpoints: [studio]))
        try sandbox.keychainTokens.save("a", studio.id)
        let model = AppModel(configuration: sandbox.configuration())
        await model.start()
        return model
    }

    @Test func aWipeFromOneOfTwoDirectMachinesKeepsTheOther() async throws {
        try await StoreSandbox.with { sandbox in
            let (studio, laptop) = try Self.twoMachines(sandbox)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            model.wipe(fromMachine: "Studio")
            #expect(model.machines.endpoints == [laptop])
            #expect(model.phase == .ready)
            #expect(try sandbox.keychainTokens.load(studio.id) == nil)
            #expect(try sandbox.keychainTokens.load(laptop.id) == "b")
            model.stop()
        }
    }

    @Test func aWipeFromTheOnlyMachineGoesToTheOnboarding() async throws {
        try await StoreSandbox.with { sandbox in
            let model = try await Self.startedWithOneMachine(sandbox)
            model.wipe(fromMachine: "Studio")
            #expect(model.needsOnboarding)
            let anyToken = try sandbox.keychainTokens.hasAnyToken()
            #expect(!anyToken)
            model.stop()
        }
    }

    @Test func aWipeWithoutASenderIsIgnoredWhenThereAreSeveralMachines() async throws {
        try await StoreSandbox.with { sandbox in
            _ = try Self.twoMachines(sandbox)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            model.wipe()
            #expect(model.machines.endpoints.count == 2)
            #expect(model.phase == .ready)
            model.stop()
        }
    }

    @Test func aWipeWithoutASenderStillWipesTheOnlyMachine() async throws {
        try await StoreSandbox.with { sandbox in
            let model = try await Self.startedWithOneMachine(sandbox)
            model.wipe()
            #expect(model.needsOnboarding)
            model.stop()
        }
    }

    @Test func aWipeFromAMemberInHubModeKeepsTheHub() async throws {
        try await HubRig.with { rig in
            try await StoreSandbox.with { sandbox in
                let model = AppModel(configuration: sandbox.configuration())
                await model.start()
                await model.pair(link: try await PairingLinks.make(for: rig.hub, name: HubRig.hubName, hub: true))
                #expect(model.isHubMode)
                model.wipe(fromMachine: HubRig.peerName)
                model.wipe()
                #expect(model.isHubMode)
                #expect(model.phase == .ready)
                #expect(try sandbox.keychainTokens.load(HubIdentity.tokenID(hub: rig.hub.url)) != nil)
                model.wipe(fromMachine: model.hubDisplayName)
                #expect(model.needsOnboarding)
                model.stop()
            }
        }
    }
}

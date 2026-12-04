import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// M32: in hub mode "Pair another device" depends on the hub's own machine, not on whichever machine sorts first.
@MainActor
struct PairOtherDeviceHubMachineTests {
    private func hello(features: [String]) throws -> StreamEvent {
        .hello(machine: try Fixtures.decode(Machine.self, "Machine", "macosWithClaude", overriding: ["features": features]), sessions: [])
    }

    /// A hub model with the member "Aaa" (sorts first) and the hub machine "Zed", both online with these features.
    private func hubModel(_ sandbox: StoreSandbox, memberFeatures: [String], hubFeatures: [String]) throws -> AppModel {
        let model = sandbox.hubModel(listing: [HubMachine(name: "Aaa", online: true), HubMachine(name: "Zed", online: true, hub: true)], hub: "Zed")
        model.apply(try hello(features: memberFeatures), from: HubIdentity.machineID(name: "Aaa"))
        model.apply(try hello(features: hubFeatures), from: HubIdentity.machineID(name: "Zed"))
        return model
    }

    @Test func theHubMachineDecidesEvenWhenAnotherMachineSortsFirst() async throws {
        try await StoreSandbox.with { sandbox in
            let model = try hubModel(sandbox, memberFeatures: [], hubFeatures: ["pair-other-device"])
            #expect(model.state.machines.first?.endpoint.name == "Aaa", "the sorted list starts with the member")
            #expect(model.pairOtherDeviceMachine(nil) != nil, "the hub can pair another device, whatever the first machine can do")
            model.stop()
        }
    }

    @Test func aHubThatCannotPairHidesTheFeatureEvenWhenTheFirstMachineCould() async throws {
        try await StoreSandbox.with { sandbox in
            let model = try hubModel(sandbox, memberFeatures: ["pair-other-device"], hubFeatures: [])
            #expect(model.pairOtherDeviceMachine(nil) == nil)
            model.stop()
        }
    }
}

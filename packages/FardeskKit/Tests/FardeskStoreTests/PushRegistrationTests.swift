import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// M30: in direct mode every machine has its own push registration: a machine that was unreachable, or paired later,
/// gets the token when its stream connects.
@MainActor
struct PushRegistrationTests {
    private let token = String(repeating: "ab", count: 32)

    @Test func aMachineThatWasUnreachableOrPairedLaterIsRegisteredWhenItConnects() async throws {
        try await TestDaemon.with { first in
            try await TestDaemon.with { second in
                try await StoreSandbox.with { sandbox in
                    let (model, endpoint) = try await readyModel(first, sandbox)
                    let dead = MachineEndpoint(name: "gone", url: URL(string: "http://127.0.0.1:9")!)
                    model.machines.add(dead)
                    try sandbox.keychainTokens.save(TestDaemon.token, dead.id)
                    model.state.sync(endpoints: model.machines.endpoints)

                    await model.registerPush(apnsToken: token, environment: .sandbox)
                    #expect(model.pushRegisteredMachines == [endpoint.id], "recorded per machine: the dead one did not take it")

                    let later = MachineEndpoint(name: "later", url: second.url)
                    try sandbox.keychainTokens.save(TestDaemon.token, later.id)
                    model.machines.add(later)
                    model.state.sync(endpoints: model.machines.endpoints)
                    model.access.tokenCache.invalidate()
                    model.openStream(for: later)
                    let registered = try await waitUntil { await MainActor.run { model.pushRegisteredMachines.contains(later.id) } }
                    #expect(registered, "its stream connected: the token goes to it, without a new launch")

                    await model.registerPush(apnsToken: token, environment: .sandbox, notifications: [.done])
                    #expect(model.pushRegisteredMachines.isSubset(of: [endpoint.id, later.id]), "other choices register everywhere again")
                    model.stop()
                }
            }
        }
    }

    /// SAM-27: a hub registration that did not reach the hub (the phone was in a tunnel) goes again with the first hub
    /// answer, not only at the next launch.
    @Test func aHubRegistrationThatDidNotGetThroughGoesAgainWhenTheHubAnswers() async throws {
        try await HubRig.with { rig in
            try await StoreSandbox.with { sandbox in
                let model = try await sandbox.startedHubModel(for: rig)
                await rig.hub.stopServer()
                await model.registerPush(apnsToken: token, environment: .sandbox)
                #expect(model.pushRegistrationKey == nil, "the hub did not get it")
                try await rig.hub.launch()
                await model.pollHub()
                #expect(model.pushRegistrationKey != nil, "the hub answered: the registration went again and was taken")
                model.stop()
            }
        }
    }
}

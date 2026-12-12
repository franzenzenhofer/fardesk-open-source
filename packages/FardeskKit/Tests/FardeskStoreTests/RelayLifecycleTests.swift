import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// One paired computer (a REAL test daemon in relay mode), a model that sees it online, a relay stand-in on loopback and a vault of
/// its own (a REAL keychain service).
@MainActor
struct RelayRig {
    let model: AppModel
    let daemon: TestDaemon
    let sandbox: StoreSandbox
    let relay: RelayStandIn
    let vault: RelayKeyVault
    let machineID: UUID

    func setup(token: String = "ab12cd34") -> RelaySetup {
        RelaySetup(relayURL: relay.url, apnsToken: token, environment: .sandbox, notifications: [.permission, .done], vault: vault)
    }

    func links() throws -> [RelayLink] { try vault.links() }

    static func with(_ body: (RelayRig) async throws -> Void) async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                try await RelayStandIn.with { relay in
                    let endpoint = try sandbox.pair(daemon)
                    let model = AppModel(configuration: sandbox.configuration())
                    await model.start()
                    try await model.waitUntilOnline(endpoint.id)
                    let vault = RelayKeyVault.forTest()
                    defer {
                        vault.deleteEverything()
                        model.stop()
                    }
                    try await body(RelayRig(model: model, daemon: daemon, sandbox: sandbox, relay: relay, vault: vault, machineID: endpoint.id))
                }
            }
        }
    }
}

/// Relay work that overlaps (R10): one owner runs it in order, and a turn-off makes earlier turn-ons stale. Against a real computer
/// and a real local relay; the register answer is held by the relay until the test lets it go.
@MainActor
@Suite(.serialized, .enabled(if: DaemonCapabilities.isCurrentBuild, DaemonCapabilities.newerThanPreviousReleaseReason))
struct RelayLifecycleTests {
    @Test func aRegistrationThatAnswersAfterTheTurnOffIsRetired() async throws {
        try await RelayRig.with { rig in
            let late = rig.relay.holdNextRegister()
            let start = Task { await rig.model.startRelayPush(rig.setup()) }
            try #expect(await rig.relay.waitUntilRegisterHeld())
            var stopCalled = false
            let stop = Task {
                stopCalled = true
                return await rig.model.stopRelayPush(vault: rig.vault)
            }
            try await eventually("the turn-off was called") { stopCalled }
            rig.relay.releaseRegister()
            _ = await start.value
            _ = await stop.value
            try #expect(rig.links().isEmpty, "no link survives the turn-off")
            try #expect(rig.daemon.relayRegistrations().isEmpty, "the computer never keeps it")
            #expect(rig.relay.appUnregisters == [late.relayId], "the late registration is ended at the relay")
        }
    }

    @Test func twoOverlappingSyncsForOneComputerMakeOneRegistration() async throws {
        try await RelayRig.with { rig in
            _ = rig.relay.holdNextRegister()
            let first = Task { await rig.model.startRelayPush(rig.setup()) }
            try #expect(await rig.relay.waitUntilRegisterHeld())
            var secondCalled = false
            let second = Task {
                secondCalled = true
                return await rig.model.startRelayPush(rig.setup())
            }
            try await eventually("the second sync was called") { secondCalled }
            rig.relay.releaseRegister()
            _ = await first.value
            _ = await second.value
            #expect(rig.relay.registerCount == 1)
            try #expect(rig.links().count == 1)
            let linked: [String] = try rig.links().map(\.relayId)
            try #expect(rig.daemon.relayRegistrations() == linked)
        }
    }

    @Test func onOffOnQuicklyFollowsTheLastChoice() async throws {
        try await RelayRig.with { rig in
            let first = rig.relay.holdNextRegister()
            let on = Task { await rig.model.startRelayPush(rig.setup()) }
            try #expect(await rig.relay.waitUntilRegisterHeld())
            var called = false
            let off = Task { await rig.model.stopRelayPush(vault: rig.vault) }
            let onAgain = Task {
                called = true
                return await rig.model.startRelayPush(rig.setup())
            }
            try await eventually("on, off and on again were called") { called }
            rig.relay.releaseRegister()
            _ = await on.value
            _ = await off.value
            let last = await onAgain.value
            #expect(last.succeeded, "\(last)")
            let links = try rig.links()
            #expect(links.count == 1 && links[0].relayId != first.relayId && !links[0].isRetiring)
            try #expect(rig.daemon.relayRegistrations() == links.map(\.relayId))
            #expect(rig.relay.appUnregisters == [first.relayId], "the stale registration was ended")
        }
    }

    @Test func aNewPushAddressDuringASyncLeavesOnlyTheNewRegistration() async throws {
        try await RelayRig.with { rig in
            let old = rig.relay.holdNextRegister()
            let sync = Task { await rig.model.startRelayPush(rig.setup(token: "ab12cd34")) }
            try #expect(await rig.relay.waitUntilRegisterHeld())
            var called = false
            let refresh = Task {
                called = true
                return await rig.model.startRelayPush(rig.setup(token: "ef56ab78"))
            }
            try await eventually("the refresh was called") { called }
            rig.relay.releaseRegister()
            _ = await sync.value
            #expect(await refresh.value.succeeded)
            let links = try rig.links()
            #expect(links.map(\.apnsToken) == ["ef56ab78"])
            try #expect(rig.daemon.relayRegistrations() == links.map(\.relayId))
            #expect(rig.relay.appUnregisters == [old.relayId], "the registration for the old address was ended")
        }
    }

    /// The relay refuses the registration for one computer: the other still gets its own, and the next sync catches up.
    @Test func aFailureForOneComputerHoldsBackNoOther() async throws {
        try await TestDaemon.with { first in
            try await TestDaemon.with { second in
                try await StoreSandbox.with { sandbox in
                    try await RelayStandIn.with { relay in
                        let ids = [try sandbox.pair(first, name: "one").id, try sandbox.pair(second, name: "two").id]
                        let model = AppModel(configuration: sandbox.configuration())
                        await model.start()
                        for id in ids { try await model.waitUntilOnline(id) }
                        let vault = RelayKeyVault.forTest()
                        defer { vault.deleteEverything() }
                        let setup = RelaySetup(relayURL: relay.url, apnsToken: "ab12cd34", environment: .sandbox, notifications: [.done], vault: vault)
                        relay.failNextRegister(with: 503)
                        let partial = await model.startRelayPush(setup)
                        #expect(partial.registered.count == 1 && partial.failures.count == 1, "\(partial)")
                        try #expect(vault.links().count == 1)
                        #expect(await model.startRelayPush(setup).registered.count == 2)
                        try #expect(vault.links().count == 2)
                        try #expect(first.relayRegistrations().count == 1)
                        try #expect(second.relayRegistrations().count == 1)
                        model.stop()
                    }
                }
            }
        }
    }
}

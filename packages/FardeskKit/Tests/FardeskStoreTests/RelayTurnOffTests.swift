import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A computer that is paired but never answers: nothing listens on port 9 of the loopback address.
private let unreachableMachine = URL(string: "http://127.0.0.1:9")!

/// A registration made by hand, the way the app stores one, for a computer or a relay the test controls.
private func handMadeLink(machineID: UUID, relay: URL) -> RelayLink {
    let made = RelayStandInRegistration.new()
    return RelayLink(
        machineID: machineID, relayUrl: relay.absoluteString, relayId: made.relayId, sendSecret: made.sendSecret,
        key: String(repeating: "k", count: 43), apnsToken: "ab12cd34", environment: .sandbox
    )
}

/// Turning the relay off says what really happened and can be finished later (R09): against a real computer, a real local relay
/// and a real keychain service.
@MainActor
@Suite(.serialized, .enabled(if: DaemonCapabilities.isCurrentBuild, DaemonCapabilities.newerThanPreviousReleaseReason))
struct RelayTurnOffTests {
    @Test func aRelayThatCannotUnregisterYetKeepsTheLinkMarkedAndARetryFinishesOnlyThatStep() async throws {
        try await RelayRig.with { rig in
            let on = await rig.model.startRelayPush(rig.setup())
            #expect(on.succeeded, "\(on)")
            let link = try #require(rig.links().first)
            rig.relay.answerUnregister(with: 503)
            let off = await rig.model.stopRelayPush(vault: rig.vault)
            try #expect(rig.daemon.relayRegistrations().isEmpty, "the computer forgot it")
            #expect(off.cleanupPending && !off.succeeded)
            #expect(off.failures.count == 1 && off.failures[0].contains("the relay did not remove it yet"), "\(off.failures)")
            #expect(rig.model.relayCleanup == off, "Settings reads the same report")
            try #expect(rig.links().map(\.retirement) == [RelayRetirement(machineForgot: true, relayUnregistered: false)])
            rig.relay.answerUnregister(with: 200)
            let registers = rig.relay.registerCount
            let retry = await rig.model.resumeRelayCleanup(vault: rig.vault)
            #expect(!retry.cleanupPending && retry.failures.isEmpty, "\(retry)")
            try #expect(rig.links().isEmpty, "the link and its secret go once the relay removed it")
            #expect(rig.relay.appUnregisters == [link.relayId, link.relayId], "one failed attempt, one retry")
            #expect(rig.relay.registerCount == registers, "a retry never registers anything")
        }
    }

    @Test func aRelayThatSaysGoneAlreadyEndsTheCleanupAndEverythingDoneLeavesNothing() async throws {
        try await RelayRig.with { rig in
            await rig.model.startRelayPush(rig.setup())
            rig.relay.answerUnregister(with: 403)
            let off = await rig.model.stopRelayPush(vault: rig.vault)
            #expect(!off.cleanupPending && off.failures.isEmpty, "\(off)")
            try #expect(rig.links().isEmpty)
            await rig.model.startRelayPush(rig.setup())
            rig.relay.answerUnregister(with: 410)
            #expect(await rig.model.stopRelayPush(vault: rig.vault).cleanupPending == false)
            await rig.model.startRelayPush(rig.setup())
            rig.relay.answerUnregister(with: 200)
            let clean = await rig.model.stopRelayPush(vault: rig.vault)
            #expect(!clean.cleanupPending && clean.failures.isEmpty, "\(clean)")
            try #expect(rig.links().isEmpty)
            try #expect(rig.daemon.relayRegistrations().isEmpty)
        }
    }

    /// One computer cannot be reached: the others are cleaned up. After a restart only the missing step runs (the relay hears no
    /// second unregister), and once that computer is no longer paired the cleanup ends.
    @Test func anUnreachableComputerHoldsBackNoOtherAndARestartRepeatsNoDoneStep() async throws {
        try await RelayRig.with { rig in
            await rig.model.startRelayPush(rig.setup())
            let live = try #require(rig.links().first)
            rig.model.stop()
            let gone = MachineEndpoint(name: "gone", url: unreachableMachine)
            try rig.sandbox.machinesFile.save(rig.sandbox.machinesFile.load().adding(gone))
            try rig.sandbox.keychainTokens.save(TestDaemon.token, gone.id)
            let stuck = handMadeLink(machineID: gone.id, relay: rig.relay.url)
            try rig.vault.save(stuck)
            let second = try await Self.restarted(rig)
            let off = await second.stopRelayPush(vault: rig.vault)
            #expect(off.cleanupPending)
            #expect(off.failures.count == 1 && off.failures[0].hasPrefix("gone was not told yet"), "\(off.failures)")
            try #expect(rig.daemon.relayRegistrations().isEmpty, "the reachable computer was cleaned up")
            try #expect(rig.links().map(\.relayId) == [stuck.relayId])
            #expect(rig.relay.appUnregisters.sorted() == [live.relayId, stuck.relayId].sorted())
            second.stop()
            let third = try await Self.restarted(rig)
            #expect(await third.resumeRelayCleanup(vault: rig.vault).cleanupPending)
            #expect(rig.relay.appUnregisters.count == 2, "the relay step was done: no second unregister")
            third.stop()
            try rig.sandbox.machinesFile.save(rig.sandbox.machinesFile.load().removing(gone.id))
            let fourth = try await Self.restarted(rig)
            #expect(await fourth.resumeRelayCleanup(vault: rig.vault).cleanupPending == false)
            try #expect(rig.links().isEmpty)
            #expect(rig.relay.appUnregisters.count == 2)
            fourth.stop()
        }
    }

    @Test func anOfflineRelayLeavesTheCleanupPendingAndNothingClaimsSuccess() async throws {
        try await StoreSandbox.with { sandbox in
            let vault = RelayKeyVault.forTest()
            defer { vault.deleteEverything() }
            let offline = handMadeLink(machineID: UUID(), relay: URL(string: "http://127.0.0.1:9")!)
            try vault.save(offline)
            let model = AppModel(configuration: sandbox.configuration())
            let off = await model.stopRelayPush(vault: vault)
            #expect(off.cleanupPending && !off.succeeded)
            #expect(off.failures.count == 1 && off.failures[0].contains("the relay did not remove it yet"), "\(off.failures)")
            try #expect(vault.links().map(\.retirement) == [RelayRetirement(machineForgot: true, relayUnregistered: false)])
        }
    }

    /// A new model on the same files and keychain, like the app after a restart, with every paired computer that answers online.
    private static func restarted(_ rig: RelayRig) async throws -> AppModel {
        let model = AppModel(configuration: rig.sandbox.configuration())
        await model.start()
        try await model.waitUntilOnline(rig.machineID)
        return model
    }
}

private extension MachineList {
    func adding(_ endpoint: MachineEndpoint) -> MachineList {
        var list = self
        list.add(endpoint)
        return list
    }

    func removing(_ id: UUID) -> MachineList {
        var list = self
        list.remove(id: id)
        return list
    }
}

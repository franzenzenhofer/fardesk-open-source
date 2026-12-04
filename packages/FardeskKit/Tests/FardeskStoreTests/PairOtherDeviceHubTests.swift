import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Ticket #96 on a hub with a member: a device paired with the hub shows the hub's pairing code on its own screen
/// ("Pair another device"), the code pairs a new device with every machine, and the code is written nowhere.
@Suite(.enabled(if: DaemonCapabilities.hasAuth, DaemonCapabilities.authSkipReason))
@MainActor
struct PairOtherDeviceHubTests {
    @Test func aDevicePairedWithTheHubShowsACodeThatPairsANewDeviceWithEveryMachineAndTheCodeIsLoggedNowhere() async throws {
        try await StoreSandbox.with { sandbox in
            try await HubRig.with { rig in
                let access = MachineAccess(tokens: sandbox.keychainTokens, timeout: 5)
                let hubLink = try PairingLink.parse(try await PairingLinks.make(for: rig.hub, name: HubRig.hubName, hub: true))
                let laptop = try await PairingExchange.token(for: hubLink, deviceName: "Laptop", access: access)
                let session = PairOtherDeviceSession(api: FardeskAPI(baseURL: rig.hub.url, token: laptop, timeout: 5), pollInterval: .milliseconds(50))
                session.start()
                try await waitForPhase(session) { if case .showing = $0 { true } else { false } }
                guard case .showing(let shown, _) = session.phase else { return }
                let payload = try PairingLink.parse(shown)
                #expect(payload.hub, "the code is the hub's: it pairs with every machine")
                #expect(payload.url == rig.hub.url)

                let phone = try await PairingExchange.token(for: payload, deviceName: "New Phone", access: access)
                try await waitForPhase(session) { $0.isFinished }
                #expect(session.phase == .paired(deviceName: "New Phone"))
                let machines = try await FardeskAPI(baseURL: rig.hub.url, token: phone, timeout: 5).hub().machines
                #expect(machines.contains { $0.name == HubRig.peerName && $0.online }, "the phone sees the member")
                #expect(machines.contains { $0.name == HubRig.deadName }, "and every other machine of the hub")
                await session.stop()

                await rig.hub.stopServer()
                await rig.peer.stopServer()
                for (name, daemon) in [("hub", rig.hub), ("member", rig.peer)] {
                    for secret in [payload.code, shown] {
                        #expect(!daemon.log.contains(secret), "\(name) daemon stdout/stderr holds the code or link")
                        #expect(!daemon.allFileText().contains(secret), "\(name) daemon files (audit, state, logs) hold the code or link")
                    }
                    #expect(!daemon.log.contains("fardesk://pair"), "\(name) daemon printed a pairing link")
                }
                #expect(rig.hub.allFileText().contains("pairing_opened"), "the audit line exists, so the scan covers the audit file")
            }
        }
    }
}

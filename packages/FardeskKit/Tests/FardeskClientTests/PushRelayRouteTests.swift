@testable import FardeskClient
import FardeskFixtures
import FardeskModels
import FardeskTestDaemon
import Foundation
import Testing

/// The relay registration of a phone, against the real daemon: a fresh install has no APNs key of its own, so it pushes through the relay.
@Suite(.enabled(if: DaemonCapabilities.isCurrentBuild, DaemonCapabilities.newerThanPreviousReleaseReason))
struct PushRelayRouteTests {
    private func request(relayUrl: String = "http://127.0.0.1:9") -> PushRelayRequest {
        PushRelayRequest(
            relayUrl: relayUrl, relayId: String(repeating: "R", count: 22), sendSecret: String(repeating: "S", count: 43),
            key: RelayPush.newKey(), notifications: [.permission, .done]
        )
    }

    @Test func aMachineWithoutItsOwnKeyAnnouncesTheRelay() async throws {
        try await TestDaemon.with { daemon in
            let machine = try await apiFor(daemon).machine()
            #expect(machine.supports(.pushRelay))
            #expect(machine.pushMode == .relay)
        }
    }

    @Test func registersAndForgetsTheRelayRegistration() async throws {
        try await TestDaemon.with { daemon in
            let api = apiFor(daemon)
            try await api.registerPushRelay(request())
            try await api.registerPushRelay(request())
            try await api.forgetPushRelay(relayId: String(repeating: "R", count: 22))
        }
    }

    @Test func refusesARelayThatIsNotHttps() async throws {
        try await TestDaemon.with { daemon in
            let error = try await #require(throws: FardeskAPIError.self) {
                try await apiFor(daemon).registerPushRelay(request(relayUrl: "http://relay.example.com"))
            }
            #expect(error.code == .invalidRequest)
        }
    }

    @Test func needsADeviceToken() async throws {
        try await TestDaemon.with { daemon in
            let error = try await #require(throws: FardeskAPIError.self) {
                try await apiFor(daemon, token: "nope").registerPushRelay(request())
            }
            #expect(error.code == .unauthorized)
        }
    }
}

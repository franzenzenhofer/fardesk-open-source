@testable import FardeskClient
import FardeskFixtures
import FardeskModels
import FardeskTestDaemon
import Foundation
import Testing

/// A computer that stops answering while the hub still counts it online (#264): the app, with its own timeout for a
/// short call, gets the hub's plain reason, not a timeout of its own. Real hub, real member, frozen. A hub of the
/// previous release waits longer than the app.
@Suite(.enabled(if: DaemonCapabilities.isCurrentBuild, DaemonCapabilities.newerThanPreviousReleaseReason))
struct HubDeadlineTests {
    @Test func theAppGetsTheHubsReasonBeforeItsOwnTimeout() async throws {
        try await HubRig.with { rig in
            let base = try #require(URL(string: "\(rig.hub.url.absoluteString)/m/Peer%20A"))
            let api = FardeskAPI(baseURL: base, token: TestDaemon.token)
            rig.peer.freeze()
            defer { rig.peer.thaw() }
            let started = Date()
            let error = try await #require(throws: FardeskAPIError.self) {
                _ = try await api.stop(sessionID: SeedSession.editsSessionID)
            }
            let seconds = Date().timeIntervalSince(started)
            print("SPEED #264 reason after \(seconds) s")
            #expect(error.status == 503)
            #expect(error.code == .machineOffline)
            #expect(seconds < FardeskAPI.defaultTimeout)
        }
    }
}

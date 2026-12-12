import FardeskStore
import FardeskTestDaemon
import Foundation

/// Waits up to five seconds for a "Pair another device" session to reach a phase; shared by its tests.
@MainActor
func waitForPhase(_ session: PairOtherDeviceSession, until done: @MainActor (PairOtherDevicePhase) -> Bool) async throws {
    try await eventually("the pairing phase", timeout: .seconds(5), every: .milliseconds(50)) { done(session.phase) }
}

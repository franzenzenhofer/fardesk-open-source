import FardeskStore
import Foundation
import Testing

/// Waits up to five seconds for a "Pair another device" session to reach a phase; shared by its tests.
@MainActor
func waitForPhase(_ session: PairOtherDeviceSession, until done: @MainActor (PairOtherDevicePhase) -> Bool) async throws {
    for _ in 0..<100 where !done(session.phase) { try await Task.sleep(for: .milliseconds(50)) }
    #expect(done(session.phase))
}

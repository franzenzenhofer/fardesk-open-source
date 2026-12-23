import FardeskModels
import Foundation

/// The two calls behind "the hub is away, another computer goes on" (docs/DAEMON.md, Stand-ins).
extension FardeskAPI {
    /// Asks the hub for this device's keys at its stand-ins.
    public func standInKeys() async throws -> StandInKeys {
        try await post(["v1", "hub", "stand-in-keys"])
    }

    /// Asks a stand-in to be the hub from now on. It looks for the hub first and answers `conflict` while that answers.
    public func takeOver() async throws {
        try await postOK(["v1", "stand-in", "take-over"])
    }
}

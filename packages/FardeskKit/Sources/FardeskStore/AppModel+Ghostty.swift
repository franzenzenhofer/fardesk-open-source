import FardeskModels
import Foundation

extension AppModel {
    /// Asks the machine to check its Ghostty control again (#157) and shows what it found. Nil on success, else the reason.
    public func checkGhostty(_ machineID: UUID) async -> String? {
        await callReturningReason(on: machineID, action: "check Ghostty control", event: ("machine.ghostty", "control checked")) { service in
            _ = try await service.probeGhostty()
            return try await service.machine()
        }
    }
}

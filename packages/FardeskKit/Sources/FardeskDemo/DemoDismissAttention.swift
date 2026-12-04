import FardeskModels
import Foundation

/// The demo answers a Dismiss of a wait at the computer (feature "dismiss-attention", #260) as the daemon does: only
/// for the chat's current wait, by its id; the chat still waits there, it only needs nobody now.
extension DemoMachineService {
    func dismissAttention(sessionID: String, attentionID: String) async throws {
        let summary = try world.record(sessionID, on: machineKey).summary
        guard summary.status == .waiting, summary.waitingFor == .terminal, let current = summary.attentionId else {
            throw DemoWorld.conflict("chat \(sessionID) does not wait at the computer: there is nothing to dismiss")
        }
        guard current == attentionID else {
            throw DemoWorld.conflict("that wait of chat \(sessionID) is over: the chat waits anew, look at it again")
        }
        try world.change(sessionID, on: machineKey, patch: ["attentionDismissed": true])
    }
}

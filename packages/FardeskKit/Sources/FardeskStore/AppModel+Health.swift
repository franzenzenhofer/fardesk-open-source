import FardeskClient
import FardeskModels
import Foundation

extension AppModel {
    /// Installs the hooks a machine's Claude homes miss and shows the health it answers. True when the machine took it.
    @discardableResult
    public func repairHooks(on machineID: UUID) async -> Bool {
        guard repairingHooks.insert(machineID).inserted else { return false }
        defer { repairingHooks.remove(machineID) }
        guard let health = await performOnMachine(on: machineID, action: "repair the approvals", { try await $0.repairHooks() }) else {
            return false
        }
        try? state.setHealth(health, on: machineID)
        recordEvent("machine.health", "hooks repaired", machineID: machineID)
        return true
    }
}

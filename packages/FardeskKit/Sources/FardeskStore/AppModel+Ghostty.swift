import FardeskModels
import Foundation

extension AppModel {
    /// Asks the machine to check its Ghostty control again (#157) and shows what it found. Nil on success, else the reason.
    public func checkGhostty(_ machineID: UUID) async -> String? {
        do {
            let service = try service(forMachine: machineID)
            _ = try await service.probeGhostty()
            try? state.setMachine(try await service.machine(), on: machineID)
            recordEvent("machine.ghostty", "control checked", machineID: machineID)
            return nil
        } catch AppStateError.unknownMachine(_) {
            return Self.unknownMachineText
        } catch {
            handleFailure(error, machineID: machineID, action: "check Ghostty control", origin: .background)
            return ErrorText.detail(error)
        }
    }
}

import FardeskClient
import FardeskModels
import Foundation

extension AppModel {
    /// Gives a machine a display name (an empty text goes back to its configured name) and shows it at once.
    /// Returns nil when the machine took it, else the reason in the machine's own words (the hub refuses a name another
    /// machine already has), for the field the person typed in. The configured name stays the machine's identity.
    public func renameMachine(_ machineID: UUID, to text: String) async -> String? {
        let name = MachineDisplayName.clean(text)
        do {
            let machine = try await service(forMachine: machineID).renameMachine(name: name)
            try? state.setMachine(machine, on: machineID)
            recordEvent("machine.name", name == nil ? "display name cleared" : "display name set", machineID: machineID)
            return nil
        } catch AppStateError.unknownMachine(_) {
            return Self.unknownMachineText
        } catch {
            handleFailure(error, machineID: machineID, action: "rename the computer", origin: .background)
            return ErrorText.detail(error)
        }
    }
}

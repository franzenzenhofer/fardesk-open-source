import FardeskClient
import FardeskModels
import Foundation

extension AppModel {
    /// Gives a machine a display name (an empty text goes back to its configured name) and shows it at once.
    /// Returns nil when the machine took it, else the reason in the machine's own words (the hub refuses a name another
    /// machine already has), for the field the person typed in. The configured name stays the machine's identity.
    public func renameMachine(_ machineID: UUID, to text: String) async -> String? {
        let name = MachineDisplayName.clean(text)
        let event = name == nil ? "display name cleared" : "display name set"
        return await callReturningReason(on: machineID, action: "rename the computer", event: ("machine.name", event)) {
            try await $0.renameMachine(name: name)
        }
    }

    /// One call on a machine whose outcome is said where the person acted (a field, a row), not in an alert: `call`
    /// answers with the machine's new info, which is shown at once. Nil when it worked, else the reason in words.
    func callReturningReason(
        on machineID: UUID,
        action: String,
        event: (area: String, text: String),
        _ call: (any FardeskService) async throws -> Machine
    ) async -> String? {
        do {
            let machine = try await call(service(forMachine: machineID))
            // A machine removed while the call ran has nothing left to show; the call itself worked.
            try? state.setMachine(machine, on: machineID)
            recordEvent(event.area, event.text, machineID: machineID)
            return nil
        } catch AppStateError.unknownMachine(_) {
            return Self.unknownMachineText
        } catch {
            handleFailure(error, machineID: machineID, action: action, origin: .background)
            return ErrorText.detail(error)
        }
    }
}

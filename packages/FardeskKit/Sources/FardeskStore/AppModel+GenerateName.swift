import FardeskModels
import Foundation

extension AppModel {
    /// Whether the Session sheet offers "Generate" next to the name: only a machine that announces "generate-name"
    /// (an unknown machine gets no button, a refused call is worse than a missing button).
    public func canGenerateName(on machineID: UUID) -> Bool {
        (try? state.machine(id: machineID))?.machine?.supports(.generateName) == true
    }

    /// The Generate button: the machine names the chat "project: current task" and stores it for the user, then the
    /// list is read again so the row shows it. The name, or nil when it failed (the notice says why).
    public func generateName(_ ref: SessionRef) async -> String? {
        guard canGenerateName(on: ref.machineID) else { return nil }
        let id = ref.sessionID
        let result = await perform(on: ref.machineID, action: "generate a name", notice: .failure(ref)) {
            try await $0.generateName(sessionID: id)
        }
        guard let result else { return nil }
        await refresh(machine: ref.machineID)
        return result.name
    }
}

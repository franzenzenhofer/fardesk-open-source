import FardeskModels
import Foundation

extension AppModel {
    /// Whether "Open on computer" is offered: only a machine that announces "open-terminal" (a Mac with Ghostty).
    public func canOpenOnComputer(_ machineID: UUID) -> Bool {
        (try? state.machine(id: machineID))?.machine?.supports(.openTerminal) == true
    }

    /// Moves the chat into a visible terminal window on its computer (owner, 2026-11-24). A chat the machine runs is
    /// ended there first and resumed in the window; the phone keeps it in the list as a terminal chat.
    @discardableResult
    public func openOnComputer(_ ref: SessionRef) async -> Bool {
        guard canOpenOnComputer(ref.machineID) else { return false }
        let id = ref.sessionID
        let done = await perform(on: ref.machineID, action: "open the chat on the computer", notice: .failureEverywhere(ref)) {
            try await $0.openInTerminal(sessionID: id)
        } != nil
        if done { await refresh(machine: ref.machineID) }
        return done
    }
}

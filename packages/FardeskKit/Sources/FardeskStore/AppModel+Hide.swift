import FardeskModels
import Foundation

/// "Remove from list" (right swipe on a stopped chat) and its undo in Settings, Hidden chats.
extension AppModel {
    /// Removes a stopped chat from the list: the row goes at once, the machine is told after. When the machine
    /// refuses, the row comes back and the list says why.
    @discardableResult
    public func hide(_ ref: SessionRef) async -> Bool {
        let id = ref.sessionID
        actOnRow(ref) { $0.removeFromListNow(id) }
        let done = await perform(on: ref.machineID, action: "remove the chat from the list", notice: .failureInList) {
            try await $0.hide(sessionID: id)
        } != nil
        if done { await refresh(machine: ref.machineID) } else { actOnRow(ref) { $0.putBackInList(id) } }
        return done
    }

    /// "End this chat" on a list row: the row says "Ending..." at once. A refusal, or a chat that still runs after
    /// `endingPatience`, shows the chat as it is again; a refusal also says why on the list.
    @discardableResult
    public func endFromList(_ ref: SessionRef) async -> Bool {
        let id = ref.sessionID
        actOnRow(ref) { $0.showEndingNow(id) }
        let done = await perform(on: ref.machineID, action: "end the chat", notice: .failureInList) {
            try await $0.kill(sessionID: id, closeTab: true)
        } != nil
        guard done else {
            actOnRow(ref) { $0.endingFailed(id) }
            return false
        }
        Task { [weak self] in
            try? await Task.sleep(for: Self.endingPatience)
            self?.actOnRow(ref) { $0.endingFailed(id) }
        }
        return true
    }

    static let endingPatience: Duration = .seconds(20)

    /// Whether this chat's row shows "Ending..." (End this chat was tapped and the machine has not said stopped yet).
    public func isEnding(_ ref: SessionRef) -> Bool {
        (try? state.machine(id: ref.machineID))?.optimistic.ending.contains(ref.sessionID) == true
    }

    /// Applies a row action to the list now. A machine that is no longer in the app has no row to change.
    func actOnRow(_ ref: SessionRef, _ change: (inout MachineState) -> Void) {
        try? state.act(on: ref.machineID, change)
    }

    /// Brings a removed chat back into the list.
    @discardableResult
    public func unhide(_ ref: SessionRef) async -> Bool {
        let id = ref.sessionID
        let done = await perform(on: ref.machineID, action: "bring the chat back") { try await $0.unhide(sessionID: id) } != nil
        if done { await refresh(machine: ref.machineID) }
        return done
    }

    /// The chats removed from the list on one machine, newest first; nil when it does not answer (not the same as none).
    public func hiddenSessions(on machineID: UUID) async -> [HiddenSession]? {
        let list = await perform(on: machineID, action: "read the hidden chats", origin: .background) { try await $0.hiddenSessions() }
        return list?.sorted { $0.updatedAt > $1.updatedAt }
    }
}

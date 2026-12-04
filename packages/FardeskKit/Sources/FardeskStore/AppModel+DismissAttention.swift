import FardeskModels
import Foundation

/// Dismissing one wait at the computer (feature "dismiss-attention", #260): the owner says "I know, leave it" for the
/// chat's current wait. The computer keeps it, so every paired device and the hub show the same; nothing reaches the
/// dialog at the computer and the chat is not muted. A new wait of the chat shows as normal.
extension MachineState {
    /// A Dismiss was chosen (or a refused one undone): the row shows it now. Returns the mark it had; nil for an unknown chat.
    @discardableResult
    public mutating func dismissNow(_ dismissed: Bool, id: String) -> Bool? {
        guard var session = sessions.first(where: { $0.id == id }) else { return nil }
        let before = session.attentionDismissed
        session.attentionDismissed = dismissed
        apply(.session(session))
        return before
    }
}

extension AppModel {
    /// The chat's computer dismisses waits at the computer. Strict: a computer whose info has not come yet offers nothing,
    /// so an older daemon never gets a route it does not know.
    public func dismissesWaits(on machineID: UUID) -> Bool {
        (try? state.machine(id: machineID))?.machine?.supports(.dismissAttention) == true
    }

    /// Dismiss stands under this chat's wait at the computer (row and chat).
    public func offersDismiss(_ session: SessionSummary, on machineID: UUID) -> Bool {
        session.offersDismiss(machineDismisses: dismissesWaits(on: machineID))
    }

    /// Dismisses the chat's current wait at the computer. It leaves the count, the filter and the badge at once; a
    /// refusal (the wait is over, the computer does not answer) puts it back and says why in plain words.
    @discardableResult
    public func dismissAttention(_ ref: SessionRef) async -> Bool {
        let id = ref.sessionID
        guard let attentionID = session(ref)?.attentionId else { return false }
        let before = (try? state.act(on: ref.machineID) { $0.dismissNow(true, id: id) }) ?? nil
        let done = await perform(on: ref.machineID, action: "dismiss the wait at the computer", notice: .failureEverywhere(ref)) {
            try await $0.dismissAttention(sessionID: id, attentionID: attentionID)
        } != nil
        if !done, let before { actOnRow(ref) { $0.dismissNow(before, id: id) } }
        return done
    }
}

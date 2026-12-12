import FardeskModels
import Foundation

/// Dismissing one wait at the computer (feature "dismiss-attention", #260): the owner says "I know, leave it" for the
/// chat's current wait. The computer keeps it, so every paired device and the hub show the same; nothing reaches the
/// dialog at the computer and the chat is not muted. A new wait of the chat shows as normal.
extension AppModel {
    /// The chat's computer dismisses waits at the computer. Strict: a computer whose info has not come yet offers nothing,
    /// so an older daemon never gets a route it does not know.
    public func dismissesWaits(on machineID: UUID) -> Bool {
        machineAnnounces(.dismissAttention, on: machineID)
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
        return await optimistically(ref, show: { $0.showNow(\.attentionDismissed, true, id: id) }) {
            await perform(on: ref.machineID, action: "dismiss the wait at the computer", notice: .failureEverywhere(ref)) {
                try await $0.dismissAttention(sessionID: id, attentionID: attentionID)
            } != nil
        }
    }
}

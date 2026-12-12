import Foundation

/// The composer drafts (`DraftStore`) and the moments the model clears them: the outbox took the message, an own answer
/// was taken, a new chat was closed (`dropPlaceholder`), a machine or the whole login is forgotten (AppModel+Forget.swift).
extension AppModel {
    /// The draft a chat's composer keeps. The Coordinator has one across its conversations, also before it has one.
    public func draftKey(for ref: SessionRef) -> DraftKey {
        ref.isPendingCoordinator || isCoordinator(ref) ? .coordinator : DraftKey(ref)
    }

    /// The outbox took the composer's message: from now on it lives there, so the draft goes in the same step and the
    /// disk follows as soon as the kept outbox has the message. A crash afterwards cannot bring the words back as a draft
    /// to send a second time, and a crash before still has them as the draft (CXA-7).
    func outboxTook(_ ref: SessionRef) {
        drafts.clear(draftKey(for: ref), after: outboxKeeper.writer.whenWritten)
    }
}

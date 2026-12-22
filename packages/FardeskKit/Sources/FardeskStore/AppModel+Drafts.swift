import Foundation

/// The composer drafts (`DraftStore`) and the moments the model clears them: the outbox took the message, an own answer
/// was taken, a new chat was closed (`dropPlaceholder`), a machine or the whole login is forgotten (AppModel+Forget.swift).
extension AppModel {
    /// The draft a chat's composer keeps. The Coordinator has one across its conversations, also before it has one.
    public func draftKey(for ref: SessionRef) -> DraftKey {
        ref.isPendingCoordinator || isCoordinator(ref) ? .coordinator : DraftKey(ref)
    }

    /// The outbox took message `id`: from now on it lives there, so a message from the composer takes its draft along in
    /// the same step. The drafts keep a copy of it on disk until the kept outbox has the message: a crash, or a write
    /// that fails, cannot lose the words from both (CXA-7, #468).
    func outboxTook(_ ref: SessionRef, _ id: UUID, from origin: MessageOrigin) {
        guard let message = outbox.message(id) else { return }
        let key = draftKey(for: ref)
        switch origin {
        case .composer: drafts.handOff(message, from: key)
        case .elsewhere: drafts.keepCopy(of: message, for: key)
        }
    }
}

/// Where the owner wrote a message.
public enum MessageOrigin: Sendable {
    /// The composer of the chat: its draft is this message.
    case composer
    /// A notification, a row sent again, Fix it: what stands in the composer is something else and stays.
    case elsewhere
}

import FardeskModels
import Foundation

/// The words of the chat actions that end or restart a chat, one place for the Actions menu, the row's menu and the
/// list swipe (owner, 2026-11-25: "End chat" everywhere, "Stop" is "Stop this turn").
public enum ChatActionWords {
    public static let endChat = "End chat"
    public static let endChatQuestion = "End this chat? Claude stops and its terminal tab closes."
    public static let stopTurn = "Stop this turn"
    public static let resumeFromSummary = "Resume from summary"
    public static let startFresh = "Start fresh"
    /// Asked once before "Start fresh" creates a chat: one tap must not cost a whole empty chat (#224).
    public static let startFreshQuestion = "Start a new chat in this folder?"
    public static let editChat = "Edit chat"
}

extension AppModel {
    /// A message typed in a chat that ended: it shows as a pending bubble at once, the chat resumes, then the message
    /// goes to the resumed chat. A failed resume leaves the bubble in the chat as "Not sent" with Retry and answers
    /// `.sent` (the message is kept there, not in the composer). The result says which chat to show (`.cleared`) when it
    /// is another one than `ref`.
    public func resumeAndSend(_ message: OutgoingMessage, in ref: SessionRef, from origin: MessageOrigin = .elsewhere) async -> SubmitResult {
        guard !message.isClearCommand, !message.isCompactCommand else { return await resumeThenSubmit(message, in: ref) }
        let now = Date()
        let id = outbox.add(message, to: ref, kind: .reply, at: now, knownRows: userRowIDs(in: ref, at: now))
        outboxTook(ref, id, from: origin)
        outbox.set(id, .queued(waitingFor: PendingMessage.resumingChat))
        sendSignal += 1
        guard let resumed = await resumeForWaitingMessages(ref) else { return .sent }
        return resumed == ref ? .sent : .cleared(resumed)
    }

    /// Resumes the chat, or waits for the resume that runs, then sends every message typed meanwhile in the order it was
    /// typed. A refusal leaves each in the chat as "Not sent" with Retry: the composer must not keep a second copy.
    private func resumeForWaitingMessages(_ ref: SessionRef) async -> SessionRef? {
        let resumed = await joinResume(ref)
        for message in outbox.pending(for: ref) where message.state == .queued(waitingFor: PendingMessage.resumingChat) {
            guard let resumed else {
                outbox.set(message.id, .failed("The chat could not be resumed"))
                continue
            }
            if resumed != ref { outbox.move(message.id, to: resumed) }
            outbox.set(message.id, .queued(waitingFor: nil))
            enqueueDelivery(message.id)
        }
        return resumed
    }

    /// A slash command has no bubble to show early: it runs on the resumed chat.
    private func resumeThenSubmit(_ message: OutgoingMessage, in ref: SessionRef) async -> SubmitResult {
        guard let resumed = await resumeForWaitingMessages(ref) else { return .failed }
        let result = await submit(message, to: resumed)
        guard result == .sent, resumed != ref else { return result }
        return .cleared(resumed)
    }

    /// "Start fresh": a new chat in the same folder, home, agent, mode and model, opened at once. An agent or machine
    /// without an empty start creates it with the first message typed there (#216).
    public func startFresh(from session: SessionSummary, on machineID: UUID) -> SessionRef {
        let homes = session.home.map { [$0] } ?? []
        let draft = NewSessionDraft.startingFresh(from: session, on: machineID)
        let request = draft.request(homeChoices: homes, agents: newChatAgents(on: machineID))
        return createChat(request, on: machineID, draft: draft)
    }
}

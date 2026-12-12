import FardeskModels
import Foundation

/// A message the computer holds back (#239): before a message reads a chat that was idle long all over again, the
/// computer asks the owner in the chat and the message waits. That question's row lists the messages it holds by the
/// client message id this app sent: held while the question is open, not sent after "Don't send". The newest question
/// that lists a message decides (a question asked again after a failure or a restart of the computer lists the ones
/// still waiting). A computer without this (feature `message-outcome`) lists nothing, and nothing changes here. Once a
/// message went out the row says to which chat (#246); after "New conversation" that is the new chat, and the message moves
/// there, so its bubble shows where it now is. A computer before that never says so, and the message stays.
extension Outbox {
    /// The words of a message not sent on the owner's answer when the computer gave no reason.
    static let notSentOnAnswer = "You chose not to send it"

    /// What the questions among `rows` say about the messages of `ref` that this app handed to the computer. The result:
    /// the chats messages of `ref` moved to because they went out there (#246: the new conversation after "New
    /// conversation"); empty when every message stayed.
    @discardableResult
    mutating func applyHeldOutcomes(_ ref: SessionRef, rows: [Activity]) -> Set<SessionRef> {
        let handed = messages.indices.filter { messages[$0].ref == ref && messages[$0].wasHandedToDaemon }
        guard let oldest = handed.map({ messages[$0].createdAt }).min() else { return [] }
        let outcomes = Self.heldOutcomes(in: rows, notBefore: oldest.addingTimeInterval(-Self.clockSkew))
        guard !outcomes.isEmpty else { return [] }
        var moved: [UUID: SessionRef] = [:]
        for index in handed {
            guard let listed = outcomes[messages[index].clientMessageId] else { continue }
            if let target = apply(listed.outcome, questionOpen: listed.open, at: index) { moved[messages[index].id] = target }
        }
        // Moved after the loop: a move keeps the indices, but the loop reads them.
        for (id, target) in moved { move(id, to: target) }
        return Set(moved.values)
    }

    /// Applies one outcome; the result is the chat the message went to when that is another chat than its own.
    private mutating func apply(_ outcome: HeldOutcome, questionOpen: Bool, at index: Int) -> SessionRef? {
        let id = messages[index].id
        switch outcome.state {
        case .held where questionOpen:
            set(id, .held)
        // Answered another way than "Don't send": it goes out now; its transcript row then says that Claude got it.
        case .held where messages[index].state == .held:
            set(id, .sent)
        case .notSent:
            if messages[index].computerTookItAt == nil { messages[index].computerTookItAt = Date() }
            set(id, .failed(outcome.reason ?? Self.notSentOnAnswer))
            messages[index].notSentOnAnswer = true
        // It went out (#246): to this chat, or to the chat that took its place, where its transcript row will show it.
        // Never sent again from here: the computer sent it once.
        case .sent:
            if messages[index].state == .held { set(id, .sent) }
            let ref = messages[index].ref
            guard let to = outcome.sessionId, !to.isEmpty, to != ref.sessionID else { return nil }
            return SessionRef(machineID: ref.machineID, sessionID: to)
        case .held, .unknown:
            break
        }
        return nil
    }

    /// The newest outcome of each client message id among the question rows not older than `time` (rows are in time
    /// order, so a later question overrides an earlier one), with whether that question is still open.
    static func heldOutcomes(in rows: [Activity], notBefore time: Date) -> [String: (outcome: HeldOutcome, open: Bool)] {
        var found: [String: (outcome: HeldOutcome, open: Bool)] = [:]
        for row in rows[startIndex(of: rows, notBefore: time)...] {
            guard case .dialog(let dialog) = row, let listed = dialog.messages else { continue }
            for outcome in listed { found[outcome.clientMessageId] = (outcome, dialog.isPending) }
        }
        return found
    }

    /// The computer answered the send, so it has the message: one grey check. A question row that already said the
    /// computer holds it, or did not send it on the owner's answer, is newer than that answer and stays.
    mutating func computerTook(_ id: UUID, waitsForTurn: Bool, at date: Date = Date()) {
        guard let message = messages.first(where: { $0.id == id }), message.state != .held, !message.notSentOnAnswer else { return }
        set(id, waitsForTurn ? .sent : .delivered, at: date)
    }

    /// True while attempt `attempt` of the message still owns it: it is sending and nothing over the stream settled it
    /// (held, not sent on the owner's answer, sent, its row arrived). Only then may that attempt's failure change it (#326).
    func attemptRuns(_ id: UUID, attempt: Int) -> Bool {
        guard let message = messages.first(where: { $0.id == id }) else { return false }
        return message.attempts == attempt && message.state == .sending && !message.notSentOnAnswer
    }

    /// A message the computer did not send on the owner's answer goes again as a new message (a new client message id):
    /// for the computer it is not a repeat of the one it already settled, so it asks again while the chat is still idle.
    mutating func prepareResend(_ id: UUID) {
        guard let index = messages.firstIndex(where: { $0.id == id }), messages[index].notSentOnAnswer else { return }
        messages[index].clientMessageId = UUID().uuidString
        messages[index].notSentOnAnswer = false
        messages[index].computerTookItAt = nil
    }
}

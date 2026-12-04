import Foundation

/// The "Why" of an own message the computer does not have yet: the reason it waits or failed (the footer's wait words,
/// the failure in the words the app has), the last error with its class, the attempts, and whether a retry is queued.
struct OwnReason {
    let own: OutboxFacts

    init(_ own: OutboxFacts) { self.own = own }

    func rows(_ rows: MessageDetails.Rows) -> [MessageDetails.Row] {
        var result: [MessageDetails.Row] = []
        if let reason { result.append(rows.words("Reason", reason)) }
        if let failure = own.lastFailure { result.append(rows.words("Last error", errorWords(failure))) }
        // The count says something once a try went wrong, or there were several: a first send in flight needs no "1".
        if own.attempts > 1 || (own.attempts > 0 && !result.isEmpty) { result.append(rows.words("Attempts", "\(own.attempts)")) }
        if let retry { result.append(rows.words("Retry", retry)) }
        return result
    }

    private var reason: String? {
        switch own.state {
        case .queued(let waiting?): DeliveryFooter.waitWords(waiting)
        case .held: Self.heldReason
        case .keptOnHub(let hub): "The computer is away. \(hub) keeps the message and hands it over when the computer is back."
        case .failed(let reason): reason
        default: nil
        }
    }

    /// The computer holds the message for the owner's answer to its question in the chat (#239).
    static let heldReason = "The chat was idle long: sending this message reads all of it again. "
        + "The computer holds it until you answer its question in the chat."

    /// "timeout, temporary": a temporary error goes again by itself, a permanent one ends in "Not sent".
    private func errorWords(_ failure: SendFailure) -> String {
        guard failure != .cancelled else { return failure.words }
        let kind = failure.next(afterAttempt: max(own.attempts, 1)) == .tryAgain ? "temporary" : "permanent"
        return "\(failure.words), \(kind)"
    }

    private var retry: String? {
        switch own.state {
        case .failed: own.lastFailure == .cancelled ? "None: a tap on the message sends it again" : "None: a tap on the message tries again"
        case .queued(PendingMessage.slowLink?), .queued(PendingMessage.tryingAgain?): "Queued: it goes again by itself"
        case .queued(PendingMessage.afterEarlier?): "After the message above"
        case .queued(PendingMessage.resumingChat?): "Once the chat runs again"
        case .queued(PendingMessage.clearingChat?): "Into the new conversation, once it runs"
        case .queued(let reason?) where PendingMessage.isStartingChat(reason): "Once the chat runs on its computer"
        case .queued(AppModel.waitingForAnswer?), .held: "After your answer"
        case .keptOnHub: "None needed: the hub sends it"
        case .queued(let machine?): "When \(machine) answers"
        default: nil
        }
    }
}

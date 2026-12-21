import Foundation

/// What became of a message the computer answered `queued` (feature `queued-watch`,
/// `GET /v1/sessions/:id/messages/:clientMessageId`): still waiting for the chat's turn, in the chat, or lost (the chat
/// went idle without it and the computer typed it once more in vain; it wrote a failure record).
public struct QueuedMessageStatus: Decodable, Sendable, Equatable {
    public enum State: String, TolerantEnum {
        case queued, delivered, lost, unknown
    }

    public let state: State
    public let reason: String?
    public let failureId: String?

    public init(state: State, reason: String? = nil, failureId: String? = nil) {
        self.state = state
        self.reason = reason
        self.failureId = failureId
    }
}

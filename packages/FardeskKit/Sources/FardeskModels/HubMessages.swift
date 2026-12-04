import Foundation

/// A message the hub keeps for a computer that is away (feature `hub-message-queue`, #261): where it waits, in the hub's
/// 202 answer to `POST .../message`.
public struct HubHeldMessage: Codable, Sendable, Hashable {
    /// The hub's own name.
    public let hub: String
    /// The computer the message is for.
    public let machine: String
    public let sessionId: String
    public let clientMessageId: String

    public init(hub: String, machine: String, sessionId: String, clientMessageId: String) {
        self.hub = hub
        self.machine = machine
        self.sessionId = sessionId
        self.clientMessageId = clientMessageId
    }
}

/// What became of one message this device asked the hub to keep.
public struct HubMessageOutcome: Codable, Sendable, Hashable {
    /// Held: the hub keeps it until the computer is back. Delivered: the computer took it. Failed: the computer refused it
    /// for good; `reason` says why in its words. A newer hub's state this app does not know is `unknown` (it keeps waiting).
    public enum State: String, TolerantEnum {
        case held
        case delivered
        case failed
        case unknown
    }

    public let clientMessageId: String
    public let machine: String
    public let sessionId: String
    public let state: State
    public let reason: String?
    public let at: Date

    public init(clientMessageId: String, machine: String, sessionId: String, state: State, reason: String? = nil, at: Date) {
        self.clientMessageId = clientMessageId
        self.machine = machine
        self.sessionId = sessionId
        self.state = state
        self.reason = reason
        self.at = at
    }
}

/// `GET /v1/hub/messages`: the messages of this device the hub keeps, and the ends of the ones it kept in the last day.
public struct HubMessageList: Codable, Sendable, Hashable {
    public let messages: [HubMessageOutcome]

    public init(messages: [HubMessageOutcome]) {
        self.messages = messages
    }
}

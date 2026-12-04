import Foundation

public enum DialogState: String, TolerantEnum {
    case pending, answered, expired, unknown
}

/// A dialog Claude Code itself asks (feature `claude-dialogs`), for example "Resume this conversation?". The app
/// shows it and sends back one of `choices`; it never decides anything on its own. The payload is opaque: its keys
/// depend on `dialogKind`, and a shape this build does not know never fails decoding.
public struct DialogActivity: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let ts: Date
    public let requestId: String
    public let dialogKind: String
    public let payload: [String: JSONValue]
    public let choices: [String]
    /// Absent while the dialog is listed as open; the daemon leaves answered and expired ones out of the open list.
    public let state: DialogState?
    /// Only on the daemon's own cold question (feature `message-outcome`): the app's messages it holds back, in order.
    /// Absent from an older daemon and from Claude Code's own dialogs.
    public let messages: [HeldOutcome]?

    private enum CodingKeys: String, CodingKey {
        case id, ts, requestId, dialogKind, payload, choices, state, messages
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        requestId = try c.decode(String.self, forKey: .requestId)
        dialogKind = try c.decode(String.self, forKey: .dialogKind)
        id = try c.decode(String.self, forKey: .id)
        ts = try c.decode(Date.self, forKey: .ts)
        payload = c.tolerant([String: JSONValue].self, forKey: .payload, default: [:])
        choices = c.tolerant([String].self, forKey: .choices, default: [])
        state = try c.decodeIfPresent(DialogState.self, forKey: .state)
        messages = c.tolerant([HeldOutcome].self, forKey: .messages)
    }

    public var isPending: Bool { state == nil || state == .pending }
}

/// What became of a message this app sent that the daemon's own cold question holds back (#239), by the client message id
/// the app sent it with. Held: it waits on the computer for the owner's answer while the question is pending, and goes out
/// once the question is answered another way. Not sent: the answer was not to send it; `reason` says why in plain words.
/// Sent (#246): it went out to the chat `sessionId`, the same chat after Resume and the summary, the new conversation
/// after "New conversation". An older daemon never says sent.
public struct HeldOutcome: Codable, Sendable, Hashable {
    public enum State: String, TolerantEnum {
        case held
        case notSent = "not_sent"
        case sent
        case unknown
    }

    public let clientMessageId: String
    public let state: State
    public let reason: String?
    /// Only with `sent`: the chat the message went to.
    public let sessionId: String?
    /// The words of the message, cut by the daemon (L-6): the card shows what an answer sends. An older daemon sends none.
    public let text: String?

    public init(clientMessageId: String, state: State, reason: String? = nil, sessionId: String? = nil, text: String? = nil) {
        self.clientMessageId = clientMessageId
        self.state = state
        self.reason = reason
        self.sessionId = sessionId
        self.text = text
    }
}

/// Body of `POST /v1/sessions/:id/dialog/:requestId`: one of the dialog's `choices`.
public struct DialogAnswerRequest: Codable, Sendable, Hashable {
    public let answer: String

    public init(answer: String) {
        self.answer = answer
    }
}

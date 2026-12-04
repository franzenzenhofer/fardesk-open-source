import FardeskModels
import Foundation

/// What a chat this app created was asked for: the choices of the sheet and the request they made (no first message,
/// no id). Try again, Change something and Start with another agent start from it.
public struct NewChatOrigin: Equatable, Sendable {
    public let request: NewSessionRequest
    public let draft: NewSessionDraft

    public init(request: NewSessionRequest, draft: NewSessionDraft) {
        self.request = request
        self.draft = draft
    }
}

/// One way on from a start that failed (#217), in the order the card shows them.
public enum NewChatFailureAction: Equatable, Sendable, Hashable {
    case tryAgain
    case changeSomething
    case startWith(agentID: String, name: String)
    case close

    public var title: String {
        switch self {
        case .tryAgain: "Try again"
        case .changeSomething: "Change something"
        case .startWith(_, let name): "Start with \(name)"
        case .close: "Close"
        }
    }

    public var identifier: String {
        switch self {
        case .tryAgain: "new-chat-try-again"
        case .changeSomething: "new-chat-change"
        case .startWith(let id, _): "new-chat-start-with-\(id)"
        case .close: "new-chat-close"
        }
    }
}

/// A start that failed, as the chat shows it above the composer: the reason in words and the ways on. Never Close alone.
public struct NewChatFailure: Equatable, Sendable {
    public let headline: String
    public let reason: String
    public let actions: [NewChatFailureAction]
    /// The computer's failure behind the card: its Report (row 3.3); the card's own Try again comes first.
    public let context: FailureContext?

    /// `failedAgent` is the agent the request named (nil = the machine's default); every other agent that can start a
    /// chat on that machine is offered.
    public init(reason: String, machine: String, failedAgent: String?, agents: NewChatAgentChoice, context: FailureContext? = nil) {
        let failed = agents.selected(failedAgent)
        headline = "\(failed?.displayName ?? "The chat") could not start on \(machine)."
        self.reason = reason
        self.context = context
        let others = agents.options.filter { $0.id != failed?.id }.map { NewChatFailureAction.startWith(agentID: $0.id, name: $0.displayName) }
        actions = [.tryAgain, .changeSomething] + others + [.close]
    }

    /// A failure whose only way on is to close it leaves the owner stuck: that is a dead end.
    public static func isDeadEnd(_ actions: [NewChatFailureAction]) -> Bool {
        actions.allSatisfy { $0 == .close }
    }
}

/// The chat screen of a chat the app has no summary for (#224): never a bare "Chat not found". It waits a moment with
/// a spinner (a chat just created or just switched to is listed a moment later), then says why, with Try again and Close.
public enum ChatMissing {
    /// How long the screen waits before it gives the reason.
    public static let wait: TimeInterval = 8

    public enum Phase: Equatable, Sendable {
        case waiting(String)
        case missing(String)
    }

    /// `machineName` is nil when this app does not know the computer (it was removed).
    public static func phase(waited: TimeInterval, machineName: String?, online: Bool) -> Phase {
        guard let machineName else { return .missing("This chat's computer is no longer paired with this app.") }
        guard waited >= wait else { return .waiting("Opening the chat on \(machineName)...") }
        return .missing(online ? "\(machineName) does not list this chat." : "\(machineName) is offline. The chat shows once it is back.")
    }

    /// The ways on of the missing screen.
    public static let actions: [NewChatFailureAction] = [.tryAgain, .close]
}

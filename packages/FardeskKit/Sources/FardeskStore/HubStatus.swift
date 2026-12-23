import Foundation

/// How the hub answers right now: the line at the top of the Machines screen.
public enum HubStatus: Equatable, Sendable {
    /// The first poll is running.
    case connecting
    case reachable
    /// The hub is away and this computer goes on in its place.
    case standIn(name: String)
    case unreachable(reason: String)

    /// The one line to show, or nil when everything is fine. Never empty words for a bad state.
    public func bannerText(hubName: String, address: String) -> String? {
        switch self {
        case .connecting: "Connecting to the hub (\(hubName))..."
        case .reachable: nil
        case .standIn(let name): "The hub (\(hubName)) does not answer. \(name) stands in for it until it is back."
        case .unreachable(let reason): "Could not reach the hub (\(hubName), \(address)): \(reason). Retrying..."
        }
    }

    public var showsSpinner: Bool { self == .connecting }

    public var isUnreachable: Bool {
        if case .unreachable = self { true } else { false }
    }
}

/// A short status for the action that is running or just ended, shown over the screen.
public struct ActionFeedback: Equatable, Sendable, Identifiable {
    public enum State: Equatable, Sendable {
        case running, succeeded, failed, info
    }

    public let id: UUID
    public let text: String
    public let state: State
    /// A chat the notice leads to (the helper of a "Fix it"); such a notice stays until it is dismissed.
    public let opens: SessionRef?
    /// The failure of a computer behind a failed notice: its Try again and Report (`FailureWays`).
    public let failure: FailureContext?
    /// A failed notice with no computer record (a local resend that dropped a file): what Fix it repairs (#559). Shown
    /// by `NoticeLine` when `failure` is nil.
    public let repair: RepairTarget?

    public init(id: UUID = UUID(), text: String, state: State, opens: SessionRef? = nil, failure: FailureContext? = nil, repair: RepairTarget? = nil) {
        self.id = id
        self.text = text
        self.state = state
        self.opens = opens
        self.failure = failure
        self.repair = repair
    }

    private static func sentence(_ action: String, machine: String) -> String {
        action.prefix(1).uppercased() + action.dropFirst() + " on \(machine)"
    }

    public static func running(_ action: String, machine: String) -> ActionFeedback {
        ActionFeedback(text: sentence(action, machine: machine) + "...", state: .running)
    }

    public static func succeeded(_ action: String, machine: String) -> ActionFeedback {
        ActionFeedback(text: sentence(action, machine: machine) + ": done", state: .succeeded)
    }

    public static func failed(_ action: String, machine: String, reason: String, failure: FailureContext? = nil) -> ActionFeedback {
        ActionFeedback(text: "Could not \(action) on \(machine): \(reason)", state: .failed, failure: failure)
    }
}

import FardeskModels
import Foundation

/// The result of a fresh check of the original operation (#565): only `works` lets a repair say Fixed.
public enum RepairVerdict: Equatable, Sendable {
    case works(String)
    case blocked(String)

    public var works: Bool { if case .works = self { true } else { false } }

    /// The words of either side.
    public var words: String {
        switch self {
        case .works(let words), .blocked(let words): words
        }
    }
}

/// What a direct repair (plain code, no AI) did.
public enum DirectRepair: Equatable, Sendable {
    /// There is nothing the app can do itself here: the AI route goes next.
    case none
    /// It acted; `successor` is the chat that goes on when the chat changed its id (a take over, a resume).
    case acted(String, successor: SessionRef?)
    /// It tried and the computer refused or did not answer: the AI route gets the reason (#562).
    case failed(String)
}

/// The fresh checks, as pure decisions over what a fresh read of the computer returned.
public enum RepairCheck {
    /// A chat goes on when it runs, or waits only for a choice the owner can make on their device, and none of its messages
    /// says Not sent. `quietFor`: how long a working chat has shown nothing new.
    public static func chat(_ session: SessionSummary, notSent: Int, requestCannotBeTyped: Bool, quietFor: TimeInterval) -> RepairVerdict {
        if notSent > 0 { return .blocked(notSent == 1 ? "A message still says Not sent." : "\(notSent) messages still say Not sent.") }
        if session.waitsAtComputer || requestCannotBeTyped { return .blocked("It still waits at a dialog this device cannot answer.") }
        if session.stalledSince != nil { return .blocked("It still shows no progress.") }
        switch session.status {
        case .working where quietFor >= quietLimit:
            return .blocked("It has shown nothing new for \(Int(quietFor / 60)) minutes.")
        case .working: return .works("It runs again.")
        case .waiting: return .works("It goes on and waits for your answer here.")
        case .idle: return .works("It is ready for your next message.")
        case .ended: return .blocked("The chat has ended.")
        case .unknown: return .blocked("Its state is not known.")
        }
    }

    /// How long a working chat may stay silent before the check calls it stuck: longer than the quiet words of the
    /// working line, so one long tool call is not called stuck at once.
    public static let quietLimit: TimeInterval = 5 * 60

    /// One message arrived when the computer delivered it or its row replaced it in the feed (it left the outbox).
    public static func message(_ message: PendingMessage?) -> RepairVerdict {
        guard let message else { return .works("The message is in the chat.") }
        switch message.state {
        case .delivered: return .works("The message arrived.")
        case .sent: return .works("The computer took the message.")
        case .sending: return .blocked("The message is still on its way.")
        case .failed(let reason): return .blocked("Not sent: \(reason)")
        case .queued, .held, .keptOnHub: return .blocked(message.statusLabel)
        }
    }

    /// An update worked when the machine runs the version it was updated to.
    public static func update(running: String?, intended: String?, online: Bool) -> RepairVerdict {
        guard online else { return .blocked("The computer does not answer.") }
        guard let intended else { return running.map { .works("It runs \($0).") } ?? .blocked("Its version is not known.") }
        return running == intended ? .works("It runs \(intended).") : .blocked("It runs \(running ?? "an unknown version"), not \(intended).")
    }

    /// A computer is back when a fresh read got its answer.
    public static func machine(online: Bool, name: String) -> RepairVerdict {
        online ? .works("\(name) answers again.") : .blocked("\(name) does not answer.")
    }

    /// A machine is healthy when it reports no health problem.
    public static func health(_ health: MachineHealth?, online: Bool) -> RepairVerdict {
        guard online else { return .blocked("The computer does not answer.") }
        guard let health else { return .works("No health problem reported.") }
        var problems: [String] = []
        if !health.homesWithoutHooks.isEmpty { problems.append("Approvals do not reach your device from \(health.homesWithoutHooks.count) Claude home(s).") }
        if health.unreadableSessions > 0 { problems.append("\(health.unreadableSessions) chat(s) cannot be read.") }
        return problems.isEmpty ? .works("No health problem left.") : .blocked(problems.joined(separator: " "))
    }
}

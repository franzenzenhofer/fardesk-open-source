import FardeskModels
import Foundation

public enum ComposerMode: Equatable, Sendable {
    case composer
    case takeover(label: String)
    case resume(label: String)
    /// A chat Fardesk cannot write to (a Codex chat today): one line of why, no field and no button.
    case readOnly(reason: String)

    static let takeoverToReply = ComposerMode.takeover(label: "Take over to reply")
    static let resumeToReply = ComposerMode.resume(label: "Resume to reply")

    /// The reply area of a session, by what can be done with it: the reply field, take over, resume, else one line of why not.
    /// `agents` is the machine's list (`Machine.agents`), which names the agent in that line; nil for an older machine.
    public init(session: SessionSummary, agents: [AgentInfo]? = nil) {
        if let reason = session.readOnlyReason(agent: AgentPresentation(session: session, agents: agents)) {
            self = .readOnly(reason: reason)
        } else if session.can(.message) {
            self = .composer
        } else {
            self = session.can(.takeover) ? Self.takeoverToReply : Self.resumeToReply
        }
    }

    public init(replyMode: ReplyMode) {
        switch replyMode {
        case .composer, .unknown: self = .composer
        case .takeover: self = Self.takeoverToReply
        case .resume: self = Self.resumeToReply
        }
    }
}

/// What a list row reads of a session: the status words and the time, without the rest of the presentation (folder,
/// terminal command, composer mode), which only the chat screen needs. A list of many rows builds one per row.
public struct RowWords: Equatable, Sendable {
    public let statusLabel: String
    public let subtitleParts: [String]
    public let relativeTime: String

    public init(session: SessionSummary, now: Date) {
        statusLabel = SessionPresentation.statusLabel(for: session, stalledMinutes: SessionRowModel.stalledMinutes(session, now: now))
        subtitleParts = SessionPresentation.subtitleParts(for: session, statusLabel: statusLabel)
        relativeTime = RelativeTimeFormat.short(from: session.updatedAt, to: now)
    }
}

/// How a session row reads (mockup 01). Shared by the CLI and the app so it is tested once.
public struct SessionPresentation: Equatable, Sendable {
    public let statusLabel: String
    /// The second line of the row; each front end joins the parts with its own separator.
    public let subtitleParts: [String]
    public let symbolName: String
    public let relativeTime: String
    public let folderLabel: String
    public let composerMode: ComposerMode
    /// The agent named in the chat header when it is not the machine's main agent ("Codex"); nil for a chat of the main agent.
    public let agentTag: String?
    /// The command that continues this session in a terminal on its machine; nil when its agent names none.
    public let terminalCommand: String?

    public init(session: SessionSummary, now: Date, agents: [AgentInfo]? = nil) {
        let words = RowWords(session: session, now: now)
        statusLabel = words.statusLabel
        subtitleParts = words.subtitleParts
        relativeTime = words.relativeTime
        symbolName = SessionRowGlyph(session: session).symbolName
        folderLabel = FolderLabel.shortened(session.cwd)
        composerMode = ComposerMode(session: session, agents: agents)
        let agent = AgentPresentation(session: session, agents: agents)
        agentTag = agent.isDefault ? nil : agent.displayName
        terminalCommand = agent.terminalCommand(sessionID: session.id)
    }

    /// The status word of a session that finished its turn; the list row highlights it (owner, 2026-11-24).
    public static let yourTurn = "Your turn"

    /// The status word while Claude runs; the list row highlights it in green.
    public static let working = "Working"
    public static let needsApproval = "Needs your approval"
    public static let needsAnswer = "Needs your answer"

    /// Claude's turn is over but jobs it started still run (owner, 2026-11-24): "Your turn · 1 job running".
    public static func jobsRunning(_ count: Int) -> String {
        "\(yourTurn)\(TextSeparator.dot)\(Plural.count(count, "job")) running"
    }

    /// The status word of an ended chat that says nothing of what it was doing.
    public static let stopped = "Stopped"

    /// The one status word (docs/design/STATES.md): what the session does, in words a non-specialist reads at a glance.
    static func statusLabel(for session: SessionSummary) -> String {
        switch (session.status, session.waitingFor) {
        // A wait at the computer the owner dismissed (#260) says so quietly.
        case (.waiting, .terminal?) where session.attentionDismissed: CardWords.waitingAtComputer
        case (.waiting, .terminal?): CardWords.needsYouAtComputer
        case (.waiting, .permission?): needsApproval
        case (.waiting, .question?), (.waiting, .dialog?): needsAnswer
        case (.waiting, .unknown?), (.waiting, nil): CardWords.needsYou
        case (.working, _): working
        case (.idle, _) where session.background > 0: jobsRunning(session.background)
        case (.idle, _): yourTurn
        case (.ended, _): stoppedWords(for: session)
        case (.unknown, _): unknownStateText
        }
    }

    /// The status words of a session with its stall, the one source for the list row, the chat header and the Live
    /// Activity (#342): a working chat the daemon marks stalled says "No progress for N min" where the others say
    /// "Working". `stalledMinutes` comes from `SessionRowModel.stalledMinutes(_:now:)`.
    static func statusLabel(for session: SessionSummary, stalledMinutes: Int?) -> String {
        stalledMinutes.map(StallWords.state(minutes:)) ?? statusLabel(for: session)
    }

    /// The narrow form of "No progress for N min".
    public static let stalledShort = "Stalled"

    /// The status words where the full ones do not fit (the chat header between Back and Actions at 320 pt): the state
    /// alone, without what it waits for or what runs. The same as `statusLabel(for:)` where that is already that short.
    public static func shortStatusLabel(for session: SessionSummary) -> String {
        switch session.status {
        case .working where session.isStalled: stalledShort
        case .waiting where session.waitDismissed: "Waiting"
        case .waiting: CardWords.needsYou
        case .idle: yourTurn
        case .ended: stopped
        case .working, .unknown: statusLabel(for: session)
        }
    }

    /// "Stopped", or what it was in the middle of when its process went away.
    public static func stoppedWords(for session: SessionSummary) -> String {
        switch session.endedWhile {
        case .working?: "\(stopped) while working"
        case .waiting?: "\(stopped) while waiting for you"
        case .unknown?, nil: stopped
        }
    }

    /// The status word, then one short sentence when there is something to say: what it works on, which dialog waits
    /// at the computer, or the last line of the answer. A stopped session says only that it stopped.
    static func subtitleParts(for session: SessionSummary, statusLabel: String) -> [String] {
        let detail = detail(of: session)
        return detail.isEmpty ? [statusLabel] : [statusLabel, detail]
    }

    static func detail(of session: SessionSummary) -> String {
        let summary = session.summary.trimmingCharacters(in: .whitespacesAndNewlines)
        switch session.status {
        case .working, .idle, .unknown: return summary
        case .ended: return ""
        case .waiting:
            // The daemon names a terminal dialog as "Needs you at the computer: <dialog>"; keep only the dialog.
            let prefix = CardWords.needsYouAtComputer
            guard session.waitingFor == .terminal, summary.hasPrefix(prefix) else { return "" }
            return String(summary.dropFirst(prefix.count)).trimmingCharacters(in: CharacterSet(charactersIn: ": ").union(.whitespaces))
        }
    }
}

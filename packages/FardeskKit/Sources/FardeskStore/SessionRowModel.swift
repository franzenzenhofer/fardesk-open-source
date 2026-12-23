import FardeskModels
import Foundation

/// The status badge on a row's agent avatar (owner design kit 2026-11-22, `public/docs/design/LIST-ROW.md`).
/// The avatar says which agent runs the session; this badge alone carries the state colour.
public enum SessionBadge: String, Equatable, Sendable, CaseIterable {
    case working
    case background
    case needsYou
    /// A wait at the computer the owner dismissed (#260): it still waits there, quietly, in grey.
    case dismissed
    case yourTurn
    case stopped

    /// The one rule for how a session looks: status, stall and background jobs together decide the badge, and the
    /// tone, glyph, colour, order and unread badge derive from it. A working chat that stopped moving is "needs you";
    /// a wait at the computer the owner dismissed is not.
    public init(session: SessionSummary) {
        self.init(status: session.status, background: session.background, stalled: session.isStalled, dismissed: session.waitDismissed)
    }

    public init(status: SessionStatus, background: Int = 0, stalled: Bool = false, dismissed: Bool = false) {
        switch status {
        case .working where stalled: self = .needsYou
        case .working: self = .working
        case .waiting where dismissed: self = .dismissed
        case .waiting: self = .needsYou
        case .idle where background > 0: self = .background
        case .idle: self = .yourTurn
        case .ended, .unknown: self = .stopped
        }
    }

    /// While the agent runs, the time is "now" and says nothing: those rows leave the time out.
    public var showsTime: Bool { self != .working && self != .background }

    /// The state meaning of this look.
    public var tone: StateTone {
        switch self {
        case .working, .background: .ok
        case .needsYou: .needsYou
        case .yourTurn: .ready
        case .dismissed, .stopped: .inactive
        }
    }

    /// The badge colour, from the one table in `StateTone.hex`.
    public var colourHex: UInt32 { tone.hex }

    /// The group of the session list: needs you first, then live chats (working, background and your turn share one
    /// group, so a finished turn does not jump groups), then stopped ones.
    public var listGroup: Int {
        switch self {
        case .needsYou: 0
        case .working, .background, .yourTurn, .dismissed: 1
        case .stopped: 2
        }
    }

    /// The chat's picture is in colour while the chat lives and grey once it is stopped (owner, 2026-11-24):
    /// the same picture, so the chat is still recognised.
    public var showsPictureInColour: Bool { self != .stopped }

    /// "In background" is outlined on a pale fill with green marks; every other badge is solid with white marks.
    public var isOutlined: Bool { self == .background }
}

/// Words at the start of a row's preview that stand out (owner, 2026-11-24): "Your turn" in blue with a dot, and
/// "Your turn · 1 job running" in green without one (the turn is over, but something Claude started still runs).
/// "Working" leads in the same green without a dot, so a running chat is told apart at a glance.
public enum PreviewLead: Equatable, Sendable {
    case yourTurn
    case jobsRunning(Int)
    case working

    init?(status: SessionStatus, background: Int, first: String?) {
        guard let first else { return nil }
        let lead: PreviewLead
        switch status {
        case .working: lead = .working
        case .idle: lead = background > 0 ? .jobsRunning(background) : .yourTurn
        default: return nil
        }
        guard first == lead.words else { return nil }
        self = lead
    }

    public var words: String {
        switch self {
        case .yourTurn: SessionPresentation.yourTurn
        case .jobsRunning(let count): SessionPresentation.jobsRunning(count)
        case .working: SessionPresentation.working
        }
    }
}

/// Everything one list row shows, so the app and its tests read the same thing: title, the muted preview
/// ("Working · After that I'll fix the tasks file..."), the time, the badge, the pin.
public struct SessionRowModel: Equatable, Sendable {
    public let title: String
    public private(set) var preview: String
    public private(set) var time: String?
    public private(set) var badge: SessionBadge
    public let agent: AgentKind
    /// The agent's own id (its avatar picture is named after it) and the SF Symbol its machine gave it, for an agent the app has no picture for.
    public let agentID: String
    public let agentSymbol: String?
    public let pinned: Bool
    /// The highlighted words the preview starts with, if any; the rest of the line is `previewAfterLead`.
    public private(set) var lead: PreviewLead?
    private let agentName: String
    /// One sentence for VoiceOver: the row is one button, the avatar, badge and pin are decorative.
    public var accessibilityLabel: String {
        [title, agentName, preview, time, pinned ? "Pinned" : nil].compactMap { $0 }.joined(separator: ", ")
    }
    /// A Dismiss button stands under the line (#260): the chat waits at the computer for a wait the computer can name.
    public let offersDismiss: Bool

    /// What the user just asked for on this row that the machine has not confirmed yet.
    public enum Pending: Equatable, Sendable {
        /// "End this chat" was tapped.
        case ending
    }

    public static let endingPreview = "Ending..."

    /// The preview after the highlighted words (" · I also told ...", or "" when nothing follows).
    public var previewAfterLead: String {
        lead.map { String(preview.dropFirst($0.words.count)) } ?? preview
    }

    public init(session: SessionSummary, now: Date, pending: Pending? = nil, agents: [AgentInfo]? = nil) {
        self.init(session: session, clock: RowClockWords(session: session, now: now, ending: pending == .ending), pending: pending, agents: agents)
    }

    /// The row with the words the clock gave it (`RowClockWords`): the same row for every moment that gives the same words.
    ///
    /// newChat: a chat this app is starting that the computer does not list yet. Its row says how the start goes
    /// ("Starting on Studio", "Waiting for Studio") under the working badge, or "Could not start" under needs you.
    /// `dismissable`: the chat's computer dismisses a wait at the computer (feature "dismiss-attention").
    public init(
        session: SessionSummary, clock: RowClockWords, pending: Pending? = nil, agents: [AgentInfo]? = nil, newChat: NewChatListing? = nil,
        dismissable: Bool = false
    ) {
        offersDismiss = pending == nil && newChat == nil && session.offersDismiss(machineDismisses: dismissable)
        let stalled = clock.stalledMinutes
        let statusLabel = SessionPresentation.statusLabel(for: session, stalledMinutes: stalled)
        let subtitleParts = SessionPresentation.subtitleParts(for: session, statusLabel: statusLabel)
        title = session.displayTitle
        let ending = pending == .ending
        badge = ending ? .stopped : newChat.map { $0.failed ? .needsYou : .working } ?? SessionBadge(session: session)
        agent = session.agent
        let presentation = AgentPresentation(session: session, agents: agents)
        agentID = presentation.id
        agentSymbol = presentation.symbol
        agentName = presentation.displayName
        pinned = session.label.pinned
        preview = ending ? Self.endingPreview : newChat?.preview ?? Self.preview(subtitleParts)
        // A chat that starts is "now": like a working row, it shows no time.
        time = newChat == nil || newChat?.failed == true ? clock.time : nil
        lead = ending || stalled != nil || newChat != nil ? nil : PreviewLead(status: session.status, background: session.background, first: subtitleParts.first)
    }

    /// The row with `words` in place of its state, its last line and its time.
    func saying(_ words: String, badge: SessionBadge) -> SessionRowModel {
        var row = self
        row.preview = words
        row.badge = badge
        row.lead = nil
        row.time = nil
        return row
    }

    /// Minutes without progress of a working session the daemon marks stalled; nil for every other session.
    static func stalledMinutes(_ session: SessionSummary, now: Date) -> Int? {
        guard session.isStalled, let since = session.stalledSince else { return nil }
        return StallWords.minutes(since: since, now: now)
    }

    /// The state word, then the newest line on one line: inner line breaks become spaces.
    static func preview(_ parts: [String]) -> String {
        parts.map { $0.split(whereSeparator: \.isNewline).joined(separator: " ") }
            .joined(separator: TextSeparator.dot)
    }
}

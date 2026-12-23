import FardeskModels
import Foundation

/// The words of a chat-list row that come from the clock: the time ("5m", none while the agent runs or the chat is
/// ending) and the minutes a stalled chat has not moved. Only these change as time passes: a tick that leaves them as
/// they were changes nothing in the row.
public struct RowClockWords: Hashable, Sendable {
    public let time: String?
    public let stalledMinutes: Int?

    public init(session: SessionSummary, now: Date, ending: Bool = false) {
        time = SessionBadge(session: session).showsTime && !ending ? RelativeTimeFormat.short(from: session.updatedAt, to: now) : nil
        stalledMinutes = SessionRowModel.stalledMinutes(session, now: now)
    }
}

/// The two settings every row reads: automatic colours, and the default picture style.
public struct SessionRowLook: Hashable, Sendable {
    public let automaticColours: Bool
    public let pictureStyle: DefaultPictureStyle

    public init(automaticColours: Bool, pictureStyle: DefaultPictureStyle) {
        self.automaticColours = automaticColours
        self.pictureStyle = pictureStyle
    }
}

/// Everything that decides how one row looks. Two equal inputs give the same row, at any time.
public struct SessionRowInputs: Equatable, Sendable {
    public let session: SessionSummary
    public let ending: Bool
    public let agents: [AgentInfo]?
    public let look: SessionRowLook
    public let clock: RowClockWords
    /// A chat this app is starting that its computer does not list yet: the row says how the start goes.
    public let newChat: NewChatListing?
    /// The chat's computer dismisses a wait at the computer (feature "dismiss-attention", #260).
    public let dismissable: Bool

    public init(
        session: SessionSummary, ending: Bool = false, agents: [AgentInfo]? = nil, look: SessionRowLook, now: Date,
        newChat: NewChatListing? = nil, dismissable: Bool = false
    ) {
        self.session = session
        self.ending = ending
        self.agents = agents
        self.look = look
        self.newChat = newChat
        self.dismissable = dismissable
        clock = RowClockWords(session: session, now: now, ending: ending)
    }

    /// A row of `machine`'s list (or of a search hit on it): whether it is being ended there, its agents, and whether
    /// its computer dismisses a wait at the computer.
    public init(session: SessionSummary, on machine: MachineState?, look: SessionRowLook, now: Date) {
        self.init(
            session: session, ending: machine?.optimistic.ending.contains(session.id) == true,
            agents: machine?.machine?.agents, look: look, now: now, newChat: machine?.newChats[session.id],
            dismissable: machine?.machine?.supports(.dismissAttention) == true
        )
    }
}

/// One chat-list row as one value (round 12 row 6.3, #198): the words, badge, time and marks (`SessionRowModel`), the
/// colour ring and the picture. A row view that takes it draws again only when this value, its own, changed.
public struct SessionRowValue: Equatable, Sendable {
    public private(set) var model: SessionRowModel
    public let colour: LabelColor?
    public let picture: ChatPictureChoice

    public init(_ inputs: SessionRowInputs) {
        model = SessionRowModel(session: inputs.session, clock: inputs.clock, pending: inputs.ending ? .ending : nil, agents: inputs.agents,
                                newChat: inputs.newChat, dismissable: inputs.dismissable)
        colour = inputs.session.shownColor(automatic: inputs.look.automaticColours)
        picture = ChatPictureChoice(session: inputs.session, style: inputs.look.pictureStyle)
    }

    /// The row with `words` in place of its state and last line (`SessionRowModel.saying`).
    func saying(_ words: String, badge: SessionBadge) -> SessionRowValue {
        var row = self
        row.model = model.saying(words, badge: badge)
        return row
    }
}

/// The row values of one list, kept in an LRU of 256 (`LRUCache`), one slot per chat: a chat whose inputs did not
/// change gets its value back without a build, so a clock tick that changes no words, a change of another chat and a
/// scroll back build nothing. One slot per chat, with its inputs beside it, rather than one per look: a chat that
/// changes a hundred times keeps one slot and does not push the other chats out. Main actor: the list reads it while
/// it draws, and nothing in it is observed.
@MainActor
public final class SessionRowValues {
    public static let limit = 256

    private struct Entry: Sendable {
        let inputs: SessionRowInputs
        let value: SessionRowValue
    }

    private var cache = LRUCache<SessionRef, Entry>(limit: limit)
    /// How many values were built (the tests count them).
    public private(set) var builds = 0

    public init() {}

    /// How many chats have a value kept.
    public var count: Int { cache.count }

    /// The value of `ref`'s row for these inputs: the kept one when they are the same, else a new one, kept.
    public func value(for ref: SessionRef, _ inputs: SessionRowInputs) -> SessionRowValue {
        if let kept = cache.value(for: ref), kept.inputs == inputs { return kept.value }
        builds += 1
        let value = SessionRowValue(inputs)
        cache.set(Entry(inputs: inputs, value: value), for: ref)
        return value
    }
}

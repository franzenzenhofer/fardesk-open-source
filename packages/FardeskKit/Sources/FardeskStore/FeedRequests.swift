import FardeskModels

/// The requests a chat's cards show below the rows, as values of one render: the cards change in the same update as
/// the rows, so a streamed change is one layout of the feed, not two.
public struct FeedRequests: Equatable, Sendable {
    /// Pending permissions and questions, oldest first.
    public let pending: [Activity]
    /// Requests waiting at the computer, oldest first.
    public let atComputer: [Activity]
    /// A request was answered on this device and the machine has not confirmed it yet.
    public let hasAnswered: Bool

    public static let none = FeedRequests(pending: [], atComputer: [], hasAnswered: false)

    init(pending: [Activity], atComputer: [Activity], hasAnswered: Bool) {
        self.pending = pending
        self.atComputer = atComputer
        self.hasAnswered = hasAnswered
    }

    public init(_ feed: SessionFeed) {
        self.init(pending: feed.pendingRequests, atComputer: feed.terminalRequests, hasAnswered: feed.hasAnsweredRequests)
    }

    /// A request card is shown, or one was just answered here (its card left at once, the chat waits a moment longer):
    /// the "needs you" card stays away.
    public var showsRequest: Bool { !pending.isEmpty || !atComputer.isEmpty || hasAnswered }
}

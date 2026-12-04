import Foundation

/// The consistent snapshot a render is built from. Every input (the feed, the outbox) is changed only on the main actor,
/// so a value taken in one main-actor turn is consistent; nothing new is locked.
///
/// It keeps the feed's blocks, not the whole `SessionFeed`: a snapshot shares the arrays it holds with the live feed, and
/// the next streamed row then copies each shared array once. Holding only the blocks keeps that copy to one array.
public struct FeedInput: Sendable {
    /// The feed's revision (`FeedBox.revision`) when the snapshot was taken.
    public let version: Int
    public let blocks: [FeedBlock]
    /// Which blocks changed since an earlier snapshot of the same feed.
    let edits: FeedBlockEdits
    public let canLoadMore: Bool
    /// The feed holds activities, also when none of them is a row (only open requests, shown as cards).
    public let hasActivities: Bool
    public let outbox: OutboxFacts
    /// The requests the cards below the rows show.
    public let requests: FeedRequests
    /// The loads that changed the feed since the snapshot before (`FeedBox.takeLoad`); nil when none said so.
    public let load: FeedLoadRequest?

    /// What the rows take from the outbox: where the messages in flight go, and which own rows Claude got.
    public struct OutboxFacts: Equatable, Sendable {
        public let placement: PendingPlacement
        public let delivered: Set<String>

        public init(placement: PendingPlacement, delivered: Set<String>) {
            self.placement = placement
            self.delivered = delivered
        }

        var messageIDs: Set<UUID> {
            Set((placement.before.values.joined() + placement.atEnd).map(\.id))
        }

        /// True when `self` only adds messages or changes their state: nothing left the outbox, no row became "got it".
        /// Such a change can be shown on the rows already built; a message leaving must wait for its row.
        func onlyAdds(to old: OutboxFacts) -> Bool {
            delivered == old.delivered && old.messageIDs.isSubset(of: messageIDs)
        }
    }

    public init(version: Int, feed: SessionFeed, pending: [PendingMessage], delivered: Set<String>, load: FeedLoadRequest? = nil) {
        self.init(
            version: version, blocks: feed.blocks, edits: feed.blockEdits, canLoadMore: feed.canLoadMore,
            hasActivities: !feed.activities.isEmpty,
            outbox: OutboxFacts(placement: PendingPlacement(pending, in: feed), delivered: delivered),
            requests: FeedRequests(feed), load: load
        )
    }

    init(
        version: Int, blocks: [FeedBlock], edits: FeedBlockEdits = FeedBlockEdits(), canLoadMore: Bool, hasActivities: Bool,
        outbox: OutboxFacts, requests: FeedRequests = .none, load: FeedLoadRequest? = nil
    ) {
        self.version = version
        self.blocks = blocks
        self.edits = edits
        self.canLoadMore = canLoadMore
        self.hasActivities = hasActivities
        self.outbox = outbox
        self.requests = requests
        self.load = load
    }
}

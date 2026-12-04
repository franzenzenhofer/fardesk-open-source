/// What the chat feed draws: finished rows in drawing order, built from one `FeedInput`.
public struct FeedRender: Sendable {
    /// The feed revision the rows were built from (`FeedInput.version`).
    public let version: Int
    public let style: FeedStyle
    /// The rows in drawing order: the blocks' rows with the messages in flight among them.
    public let items: [FeedItem]
    /// "Load earlier messages" belongs above the rows. Never on a first screen: the rows above it are still coming.
    public let canLoadMore: Bool
    public let hasActivities: Bool
    /// Only the newest screen of the feed, built at once while the rest is built in the background.
    public let isFirstScreen: Bool
    /// The outbox facts the pending rows and the "got it" marks were made from.
    public let outbox: FeedInput.OutboxFacts
    /// The requests the cards below the rows show, from the same feed as the rows.
    public let requests: FeedRequests
    /// How long the build took, in milliseconds.
    public let buildMilliseconds: Double
    /// How the rows differ from the render the feed showed before this one; set when the renderer publishes it.
    public internal(set) var changes = FeedChanges.reload
    /// The load this render answers (the merged requests of the changes it shows); set when the renderer publishes it.
    public internal(set) var load = FeedLoadRequest.samePlace()
    /// Counts the renders a renderer published: every new render has a higher one, also when its version is the same
    /// (a message sent is shown on the rows already built).
    public internal(set) var serial = 0
    /// The rows of the blocks alone, in order: what the next build reuses.
    let rows: [FeedItem]
    /// The block edits of the feed the rows were built from.
    let edits: FeedBlockEdits

    /// How many of the feed's blocks the items hold (pending messages not counted).
    public var blockCount: Int { rows.count }
    public var firstBlockID: String? { rows.first?.id }
    public var lastBlockID: String? { rows.last?.id }
    /// The chat's newest block: the working line below the rows reads it.
    public var lastBlock: FeedBlock? { rows.last?.block }
    /// The ids of the blocks, oldest first.
    public var blockIDs: [String] { rows.map(\.id) }

    /// A message of this app is on its way in this chat.
    public var hasPending: Bool { !outbox.placement.atEnd.isEmpty || !outbox.placement.before.isEmpty }

    /// Nothing to draw: no row, no message in flight, no open request.
    public var isBlank: Bool { items.isEmpty && !hasActivities }

    /// The rows whose arrival animates (chat feel spec 1.7): rows added at the very end while the feed follows its
    /// end (`FeedChanges.animatedInserts`), and only for a change where the feed stands (a streamed row, a send). A
    /// chat opened, the newest page read again or older rows land without animation, also where they add at the end.
    public func animatedInserts(following: Bool) -> Set<String> {
        load.kind == .samePlace ? changes.animatedInserts(following: following) : []
    }
}

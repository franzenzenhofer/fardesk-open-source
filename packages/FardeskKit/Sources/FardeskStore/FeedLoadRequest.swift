/// What one rebuild of a feed's rows answers (chat feel spec 1.8): the kind of load that caused it, where the feed
/// should go with it, and the ids that changed.
///
/// Every change of a feed adds its request to the one pending (`merged`): the kinds of higher priority win (open,
/// jump to a row, newest, older, same place, in that order), the changed ids are united, and a scroll intent is never
/// replaced by none. The renderer runs one build at a time for the merged request and takes the next one after it.
public struct FeedLoadRequest: Equatable, Sendable {
    /// Lowest priority first.
    public enum Kind: Int, Comparable, Sendable {
        /// A change where the feed stands: a streamed row, a message sent or its state, a request answered.
        case samePlace
        /// Older rows above ("Load earlier").
        case older
        /// The newest page, read again (back online, Load again).
        case newest
        /// To one row (a search hit, a jump button).
        case jump
        /// A chat opened: its cached rows, its first page, a reload.
        case open

        public static func < (lhs: Kind, rhs: Kind) -> Bool { lhs.rawValue < rhs.rawValue }
    }

    /// Where the feed should be once the rows of the load are drawn.
    public enum Scroll: Equatable, Sendable {
        case end
        case row(String)
        /// The rows being read stay where they are.
        case keepPlace
    }

    public let kind: Kind
    public let scroll: Scroll?
    /// The ids the load changed (activities, requests, messages), so far as the caller knows them.
    public let ids: Set<String>

    public init(kind: Kind, scroll: Scroll? = nil, ids: Set<String> = []) {
        self.kind = kind
        self.scroll = scroll
        self.ids = ids
    }

    public static let open = FeedLoadRequest(kind: .open, scroll: .end)
    public static let newest = FeedLoadRequest(kind: .newest)
    public static let older = FeedLoadRequest(kind: .older, scroll: .keepPlace)
    /// A message the owner sent: shown where the feed stands, and the feed goes to its end.
    public static let send = FeedLoadRequest(kind: .samePlace, scroll: .end)

    public static func jump(to id: String) -> FeedLoadRequest {
        FeedLoadRequest(kind: .jump, scroll: .row(id), ids: [id])
    }

    public static func samePlace(_ ids: Set<String> = []) -> FeedLoadRequest {
        FeedLoadRequest(kind: .samePlace, ids: ids)
    }

    /// This request and `other` as one: the kind of higher priority wins (on a tie the newer, `other`), with its scroll
    /// intent, or the other's when it has none; the ids are united.
    public func merged(with other: FeedLoadRequest) -> FeedLoadRequest {
        let (winner, loser) = kind > other.kind ? (self, other) : (other, self)
        return FeedLoadRequest(kind: winner.kind, scroll: winner.scroll ?? loser.scroll, ids: ids.union(other.ids))
    }

    /// The owner watches for this load: its build runs at user-initiated priority. Every load but older rows: a
    /// streamed answer is what "event to row" measures, and its build is a fraction of a millisecond (2,000 rows,
    /// `FeedBuildTimeTests`). Older rows parse a whole page and come above what the owner reads: one step lower, so
    /// they never compete with the main thread while the owner scrolls.
    public var isAwaited: Bool { kind != .older }
}

extension FeedLoadRequest? {
    /// The pending request with `request` added.
    func adding(_ request: FeedLoadRequest) -> FeedLoadRequest {
        self?.merged(with: request) ?? request
    }
}

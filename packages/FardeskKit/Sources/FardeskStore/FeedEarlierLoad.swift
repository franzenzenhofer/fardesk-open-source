import Foundation

/// When older rows load by themselves (round 12 row 2.8, #180): while the owner reads further up and comes within
/// `screensAhead` screen heights of the oldest loaded row, checked after every layout and every move of the feed, so
/// the page is there before he reaches it. "Load earlier messages" stays above the rows as a button (for VoiceOver,
/// and as the way after a load failed).
///
/// One load at a time, starts at least `spacing` seconds apart, a failed one asked once more after `retryDelay`
/// (`AppModel.loadOlderAhead`); after that nothing starts by itself until a load brought rows again.
///
/// Scrolling on while the rows are on their way is safe: they wait while the scroll moves the feed
/// (`FeedHold.scroll`), land when it rests, and the row being read is taken right before they land
/// (`FeedScrollMemory`), not when the load started.
public struct FeedEarlierLoad: Equatable, Sendable {
    /// The height of the button (its tap target).
    public static let buttonHeight = 44.0
    public static let screensAhead = 3.0
    public static let spacing = 2.0
    public static let retryDelay = 1.0

    public private(set) var isLoading = false
    private var lastStart: Date?
    private var broughtNothing = false

    public init() {}

    /// The oldest loaded row is at most `screensAhead` screens above what shows, in a feed that scrolls (a short
    /// history opened at its end never scrolls, so nothing loads there by itself).
    public static func isNearLoadedEdge(_ viewport: FeedPinning.Viewport) -> Bool {
        viewport.contentHeight > viewport.containerHeight
            && viewport.offset <= screensAhead * viewport.containerHeight
    }

    /// May a load start by itself now? Never while one runs, after one that brought nothing, or while the feed
    /// follows its end.
    public func mayStart(canLoadMore: Bool, follows: Bool, nearEdge: Bool) -> Bool {
        canLoadMore && !isLoading && !broughtNothing && !follows && nearEdge
    }

    /// A load begins. Returns how long a load that started by itself waits before it asks, to keep the starts apart
    /// (a tap on the button does not wait).
    @discardableResult
    public mutating func begin(at now: Date) -> TimeInterval {
        let wait = lastStart.map { max(0, Self.spacing - now.timeIntervalSince($0)) } ?? 0
        isLoading = true
        lastStart = now.addingTimeInterval(wait)
        return wait
    }

    /// The load is over; `arrived`: the machine sent a page.
    public mutating func ended(arrived: Bool) {
        isLoading = false
        broughtNothing = !arrived
    }
}

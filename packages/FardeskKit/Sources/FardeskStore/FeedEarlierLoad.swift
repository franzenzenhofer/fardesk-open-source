import Foundation

/// When older rows load by themselves (round 12 row 2.8, first half): the "Load earlier messages" button above the rows
/// starts its load when the owner's own scroll comes to rest with the button in sight. It stays a button too (for
/// VoiceOver, and as the way when this rule says no).
///
/// The owner often scrolls on while the rows are on their way. That is safe: the rows wait while his scroll moves the
/// feed (`FeedHold.scroll`), land when it rests, and the row being read is taken right before they land
/// (`FeedScrollMemory`), not when the load started.
public enum FeedEarlierLoad {
    /// The height of the button (its tap target).
    public static let buttonHeight = 44.0

    /// The button is in sight in a feed that scrolls: at least half of it shows under the bar. A feed that fits the
    /// screen (a short history opened at its end) shows the button without any scroll, so it never counts.
    public static func buttonInSight(_ viewport: FeedPinning.Viewport) -> Bool {
        viewport.contentHeight > viewport.containerHeight
            && viewport.offset <= FeedMetrics.feedPadding + buttonHeight / 2
    }

    /// May a load start by itself now, as the owner's scroll came to rest? One load at a time, none while one runs,
    /// none after a load that brought nothing (the start, or a failed call: the button is the way to try again), none
    /// while the feed follows its end, and only with the button in sight in a feed that scrolls.
    public static func mayStart(
        canLoadMore: Bool, isLoading: Bool, lastLoadBroughtNothing: Bool, follows: Bool, buttonInSight: Bool
    ) -> Bool {
        canLoadMore && !isLoading && !lastLoadBroughtNothing && !follows && buttonInSight
    }
}

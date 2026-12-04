/// One reason the owner's hand is busy on the feed, so a finished render waits before it lands (chat feel spec 1.9):
/// the keyboard moving, a long-press menu open, a bubble being dragged, a row of the feed animating its arrival, and
/// the owner's own scroll (for older rows only, see `scroll`).
///
/// Each reason has an id (the menu, the dragged row, the animating row), so two of a kind are told apart and an end
/// that comes twice, or for a reason that never began, changes nothing.
public struct FeedHold: Hashable, Sendable {
    public enum Kind: Hashable, Sendable {
        /// The keyboard opens or closes (will show to did show, will hide to did hide).
        case keyboard
        /// A long-press menu of a bubble is open.
        case menu
        /// A bubble is being dragged (swipe to reply, swipe for details).
        case drag
        /// A row the feed added at its end is fading in.
        case rowAnimation
        /// The owner's own scroll: a finger on the feed, or the fling it started, until the feed rests. It holds only a
        /// render that puts older rows above (`FeedLanding`): those land at rest, where the row being read can be kept
        /// in its place, never under the finger. Its end is never missed (the scroll view reports every rest), so the
        /// longest wait does not forget it.
        case scroll
    }

    public let kind: Kind
    public let id: String

    public init(kind: Kind, id: String) {
        self.kind = kind
        self.id = id
    }

    /// There is one keyboard.
    public static let keyboard = FeedHold(kind: .keyboard, id: "")
    /// There is one scroll of the feed.
    public static let scroll = FeedHold(kind: .scroll, id: "")

    public static func menu(_ id: String) -> FeedHold { FeedHold(kind: .menu, id: id) }
    public static func drag(_ id: String) -> FeedHold { FeedHold(kind: .drag, id: id) }
    public static func rowAnimation(_ id: String) -> FeedHold { FeedHold(kind: .rowAnimation, id: id) }
}

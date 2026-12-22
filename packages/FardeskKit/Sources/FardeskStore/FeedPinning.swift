import Foundation

/// The numbers of the chat feed's one scroll design (`FeedView`): the feed follows its end until the owner's own
/// scrolling stops that, and every write of the position is decided from measured numbers, after the layout.
public enum FeedPinning {
    /// Only this close to the end counts as "at the end": reading a little higher up must not count as following.
    public static let nearEnd = 24.0

    /// A following feed found this far from its end was not kept there by the system: worth a line in the log.
    public static let farFromEnd = 200.0

    /// After a render landed while the owner reads further up, the row being read is held in its place for this many
    /// seconds of layouts at most (`FeedScrollMemory`): long enough for the new rows to settle, short enough that a
    /// layout long after it (a picture that loads) is not answered with a write.
    public static let placeHold = 1.0
    /// Offsets closer than this are the same place: no write.
    public static let samePlace = 0.5

    /// The newest rows of a feed are laid out for real; only what lies further up is lazy. At least this many.
    public static let eagerRows = 150
    /// The border between lazy and real rows moves in steps of this many rows, so a new row does not move a row
    /// from one stack into the other each time.
    public static let eagerStep = 50

    /// The index of the first row that is laid out for real: 0 for a feed of up to `eagerRows + eagerStep - 1` rows.
    public static func eagerStart(count: Int) -> Int {
        max(0, (count - eagerRows) / eagerStep * eagerStep)
    }

    /// True when the last row is in sight: the feed is at its end, or the whole feed fits on the screen.
    public static func isAtEnd(visibleBottom: Double, contentHeight: Double, containerHeight: Double) -> Bool {
        contentHeight <= containerHeight || visibleBottom >= contentHeight - nearEnd
    }

    /// What the scroll view measured after a layout: the feed's own numbers, nothing estimated by us.
    public struct Viewport: Equatable, Sendable {
        public let offset: Double
        public let visibleBottom: Double
        public let contentHeight: Double
        public let containerHeight: Double

        public init(offset: Double, visibleBottom: Double, contentHeight: Double, containerHeight: Double) {
            self.offset = offset
            self.visibleBottom = visibleBottom
            self.contentHeight = contentHeight
            self.containerHeight = containerHeight
        }

        public var isAtEnd: Bool {
            FeedPinning.isAtEnd(visibleBottom: visibleBottom, contentHeight: contentHeight, containerHeight: containerHeight)
        }

        /// True when the screen stands below the end of the feed: the content got shorter under it (a tall card was
        /// answered and left) and the system kept the offset. Nothing is drawn there, the chat looks blank.
        public var isPastEnd: Bool {
            offset > FeedPinning.samePlace && visibleBottom > contentHeight + FeedPinning.nearEnd
        }

        /// How far the lower edge of the screen is from the end of the feed.
        public var distanceFromEnd: Double { contentHeight - visibleBottom }

        /// True when the content or the screen changed size, not merely the position.
        public func sizeChanged(from old: Viewport) -> Bool {
            contentHeight != old.contentHeight || containerHeight != old.containerHeight
        }

        /// The offset at which the screen is `distance` from the end again: after older rows were put above, the rows
        /// being read are back where they were, whatever the system did with the offset in between.
        public func offset(keepingEndDistance distance: Double) -> Double {
            max(0, offset + (contentHeight - distance - visibleBottom))
        }
    }
}

/// Where a row of the feed is laid out, in the feed's content (0 is the content's top): measured by the layout, so a
/// row without a measured size (a picture, a message in flight) has one too, and a lazy row is where the list put it.
public struct RowFrame: Equatable, Sendable {
    public let top: Double
    public let bottom: Double

    public init(top: Double, bottom: Double) {
        self.top = top
        self.bottom = bottom
    }
}

/// The row the owner reads, kept where it is on screen while the feed changes around it (chat feel spec 1.11).
///
/// Taken right before a render lands, from the frames of the layout still on screen: a row of a block (an own message,
/// an answer, a steps line, a note) that is on screen and is still in the new render. Never a message in flight, a
/// mark, the "Load earlier" button, the working line or a card: those are not block rows. Older rows above anchor from
/// the top (the first such row on screen), everything else from the bottom (the last one), and a row whose own look
/// did not change is preferred. After the new layout the screen moves by as much as the row's top moved, so a row that
/// changed its own height keeps its top: the words being read stay, it grows or shrinks below them.
public struct FeedAnchor: Equatable, Sendable {
    public enum Edge: Sendable {
        case top
        case bottom
    }

    /// The name of the feed content's coordinate space, in which `RowFrame`s are measured.
    public static let contentSpace = "feed-content"

    public let id: String
    /// The row's top and the screen's top (`FeedPinning.Viewport.offset`) when it was taken.
    let rowTop: Double
    let screenTop: Double

    /// The screen's top at which the row is where it was on screen, now that its top is at `top`.
    public func offset(rowTop top: Double) -> Double {
        max(0, screenTop + top - rowTop)
    }

    /// The edge a load anchors from: older rows above from the top, everything else from the bottom. Nil for a load
    /// that takes the feed somewhere else (its end after a send or an open, a row): nothing is anchored then.
    public static func edge(for load: FeedLoadRequest) -> Edge? {
        switch load.scroll {
        case .end?, .row?: nil
        case .keepPlace?: .top
        case nil: load.kind == .older ? .top : .bottom
        }
    }

    /// The anchor for `new` landing over the rows `shown`, from `frames` and the part of the content on screen
    /// (`screenTop` to `screenBottom`); nil when no row qualifies. Cost: one walk over the rows shown, once per landing.
    public static func choose(
        from edge: Edge, shown: [FeedItem], frames: [String: RowFrame], screenTop: Double, screenBottom: Double, new: FeedRender
    ) -> FeedAnchor? {
        var onScreen: [(id: String, frame: RowFrame)] = []
        for item in shown where item.block != nil && !new.changes.removed.contains(item.id) {
            guard let frame = frames[item.id], frame.bottom > screenTop, frame.top < screenBottom else { continue }
            onScreen.append((item.id, frame))
        }
        if edge == .bottom { onScreen.reverse() }
        let kept = onScreen.first { new.changes.rows[$0.id] != .appearanceChanged } ?? onScreen.first
        return kept.map { FeedAnchor(id: $0.id, rowTop: $0.frame.top, screenTop: screenTop) }
    }
}

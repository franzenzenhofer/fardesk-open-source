import Foundation

/// What the feed remembers about its position between two layouts. Not observed: nothing redraws when it changes.
///
/// The rule it serves: the state is taken BEFORE an update and the position is decided AFTER it (chat feel spec 1.11).
/// - It keeps the last measured screen (`measured`) and where each drawn row is laid out (`rowLaidOut`).
/// - Right before a render lands (`willLand`), while the feed does not follow its end, it takes the row being read
///   (`FeedAnchor`). Without such a row, older rows above keep the distance from the end instead, as before.
/// - After every layout, `target` is the offset that puts the row back where it was on screen, or nil when it is
///   there. The feed writes it; that is its one writer.
/// - The place is held for `FeedPinning.placeHold` after the last render landed (rows settle in more than one layout):
///   a render that lands meanwhile keeps the same row while it is still there. The owner's scroll (`scrolling`) or
///   following the end ends it at once, and while he scrolls none is taken.
/// - The row is taken when the render LANDS, not when its load started: where the owner scrolled to while older rows
///   were on their way is the place that is kept (a load that starts by itself at rest, `FeedEarlierLoad`, is often
///   followed by more scrolling before its rows are there).
@MainActor
public final class FeedScrollMemory {
    /// What is held after a render landed: the row being read, and the distance from the end at that moment. The
    /// distance is the fallback while the row has no frame: a lazy row that the new rows pushed off the screen leaves
    /// the layout (its frame is gone) until the write brings it back; then its frame corrects the place.
    private struct Hold {
        let anchor: FeedAnchor?
        let endDistance: Double?
        var landed: Date
    }

    private var viewport: FeedPinning.Viewport?
    private var frames: [String: RowFrame] = [:]
    private var held: Hold?

    /// Mirrors the feed's `follows`: while the feed follows its end, following wins and nothing is held.
    public var follows = true {
        didSet { if follows { held = nil } }
    }

    /// True while the owner's own scroll moves the feed (a finger on it, or its fling): the finger decides where the
    /// screen is, so a place held from before ends at once and none is taken. A held place is a fixed screen top,
    /// written after every measurement; under a moving finger that write would pull the screen back against it. Older
    /// rows therefore wait for the rest (`FeedHold.scroll`) and are anchored there; a render that lands during the
    /// scroll anyway (rows at the end, the owner's own message, a request for him) keeps the offset the system keeps.
    public var scrolling = false {
        didSet { if scrolling { held = nil } }
    }

    public init() {}

    /// The screen as the scroll view measured it after a layout or a move.
    public func measured(_ viewport: FeedPinning.Viewport) {
        self.viewport = viewport
    }

    /// Row `id` is laid out at `frame` (nil: it left the layout). True when it is the row being held, so its move is
    /// answered at once.
    @discardableResult
    public func rowLaidOut(_ id: String, at frame: RowFrame?) -> Bool {
        frames[id] = frame
        return held?.anchor?.id == id
    }

    /// The row being held, if any.
    public var anchorID: String? { held?.anchor?.id }

    /// `new` is about to replace `shown` on screen: take the row being read from the layout still drawn. Without such
    /// a row, older rows above keep the distance from the end; any other load holds nothing (a new row at the end
    /// must not move the screen, and the system keeps the offset).
    public func willLand(_ new: FeedRender, over shown: FeedRender?, now: Date = Date()) {
        guard let shown, !follows, !scrolling, let viewport, let edge = FeedAnchor.edge(for: new.load) else {
            held = nil
            return
        }
        if var kept = holding(now), let anchor = kept.anchor, !new.changes.removed.contains(anchor.id) {
            kept.landed = now
            held = kept
            return
        }
        let anchor = FeedAnchor.choose(
            from: edge, shown: shown.items, frames: frames, screenTop: viewport.offset, screenBottom: viewport.visibleBottom, new: new
        )
        held = anchor == nil && edge == .bottom ? nil : Hold(anchor: anchor, endDistance: viewport.distanceFromEnd, landed: now)
    }

    /// The offset to write after the newest layout, so the row being read is where it was; nil when it is there or
    /// nothing is held.
    public func target(now: Date = Date()) -> Double? {
        guard let held = holding(now), let viewport else { return nil }
        var wanted: Double?
        if let anchor = held.anchor, let frame = frames[anchor.id] {
            wanted = anchor.offset(rowTop: frame.top)
        } else if let distance = held.endDistance {
            wanted = viewport.offset(keepingEndDistance: distance)
        }
        guard let wanted, abs(wanted - viewport.offset) >= FeedPinning.samePlace else { return nil }
        return wanted
    }


    private func holding(_ now: Date) -> Hold? {
        guard let held, now.timeIntervalSince(held.landed) <= FeedPinning.placeHold else {
            self.held = nil
            return nil
        }
        return held
    }
}

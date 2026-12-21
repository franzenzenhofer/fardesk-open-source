import Foundation

/// The numbers of the swipe right on a bubble that starts a reply (chat feel spec 2.1, round 12 row 4.1): it starts only
/// when the drag is more sideways than vertical and does not begin at the left edge (the edge-back swipe wins); up to
/// 55 pt the bubble follows the finger, past it only a quarter of the rest; the icon behind it moves at an eighth of the
/// finger's speed and pops once the threshold is passed.
public enum ReplySwipe {
    /// Finger travel in points after which a release replies.
    public static let threshold = 55.0
    /// A drag that starts closer to the left edge than this is the edge-back swipe, not a reply.
    public static let edgeWidth = 24.0
    /// The share of the finger's travel past the threshold that the bubble follows.
    public static let resistance = 0.25
    /// The icon's speed against the finger's.
    public static let iconSpeed = 0.125
    /// The icon's size once it popped.
    public static let poppedScale = 1.16

    /// Does a drag that has moved `dx` right and `dy` down, from `startX` in the window, begin a reply swipe?
    public static func starts(dx: Double, dy: Double, startX: Double) -> Bool {
        dx > 0 && abs(dx) > abs(dy) && startX > edgeWidth
    }

    /// How far the bubble is drawn from its place for a finger travel of `travel`.
    public static func shown(_ travel: Double) -> Double {
        let right = max(travel, 0)
        return right <= threshold ? right : threshold + (right - threshold) * resistance
    }

    /// How far the icon is drawn from the row's edge.
    public static func iconOffset(_ travel: Double) -> Double {
        shown(travel) * iconSpeed
    }

    /// Has the finger gone far enough that a release replies?
    public static func passed(_ travel: Double) -> Bool {
        travel >= threshold
    }

    /// The icon's opacity: it fades in over the first half of the way.
    public static func iconOpacity(_ travel: Double) -> Double {
        min(max(travel / (threshold / 2), 0), 1)
    }
}

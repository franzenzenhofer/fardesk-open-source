import Foundation

/// The one motion language of the app (chat feel spec 5.1 and 8): every movement is a spring, named by what it means and
/// defined by its response (seconds) and damping ratio. The app's `Motion` turns each preset into a SwiftUI animation;
/// nothing in the app writes a curve of its own.
public enum MotionPreset: String, CaseIterable, Sendable {
    /// Something changed state: a row leaves or comes back, a section opens, the feed moves to its end. No bounce.
    case state
    /// The app confirms what the user did: a menu, a banner that settles. A little bounce.
    case confirm
    /// A playful swap of two buttons in one place (Send and mic). Visibly bouncy.
    case playful
    /// A small accent pops in (the quote icon of a swipe). Very bouncy and short.
    case pop
    /// Something shows or hides without moving: a quick fade, no bounce.
    case fade
    /// A value moves to its next value, such as the fill of an upload ring (spec 5.2: 0.2 s, from the value shown).
    case progress

    /// Seconds per turn of a ring that turns without an end to settle on (not a spring): the dotted ring of a message
    /// on its way, the arc of an upload whose total is not known yet.
    public static let turnSeconds: TimeInterval = 1

    /// Seconds until the spring has mostly settled; shorter is quicker.
    public var response: Double {
        switch self {
        case .state: 0.3
        case .confirm: 0.3
        case .playful: 0.25
        case .pop: 0.2
        case .fade: 0.2
        case .progress: 0.2
        }
    }

    /// 1 is critically damped (no overshoot); lower values bounce more.
    public var dampingRatio: Double {
        switch self {
        case .state: 1.0
        case .confirm: 0.85
        case .playful: 0.645
        case .pop: 0.06
        case .fade: 1.0
        case .progress: 1.0
        }
    }

    /// The spring's stiffness at mass 1: (2 pi / response)^2.
    public var stiffness: Double { pow(2 * Double.pi / response, 2) }

    /// The spring's damping at mass 1: 4 pi * damping ratio / response.
    public var damping: Double { 4 * Double.pi * dampingRatio / response }
}

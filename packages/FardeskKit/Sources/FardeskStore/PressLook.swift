import Foundation

/// How the app's own button styles answer the finger (round 12 row 4.4, ticket 190): the button dims in the same frame
/// the finger lands (`isPressed` turns true on touch-down), with no animation in, and comes back with a short fade when
/// the finger lifts. The system styles (`.plain`, `.borderless`, `.bordered`) dim on their own.
public enum PressLook {
    /// The opacity of a pressed button: dimmed, still readable.
    public static let pressedOpacity = 0.7

    public static func opacity(isPressed: Bool) -> Double { isPressed ? pressedOpacity : 1 }

    /// The motion of the change: none on the way in (the dim must not lag the finger), a quick fade on the way out.
    public static func motion(isPressed: Bool) -> MotionPreset? { isPressed ? nil : .fade }
}

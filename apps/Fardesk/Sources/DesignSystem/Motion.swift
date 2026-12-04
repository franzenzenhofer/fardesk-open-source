import FardeskStore
import SwiftUI

/// Every animation of the app comes from here (chat feel spec 5.1, numbers in `MotionPreset`). Each is a spring built
/// from response and damping ratio, so a movement can be interrupted mid-flight and the next one starts from where it
/// is. Pick the preset by what the movement means; a layout test fails on a curve written anywhere else.
enum Motion {
    /// A state change: rows leave, come back or move, a section opens or closes, the view scrolls to a place. The default.
    static let state = animation(.state)
    /// A confirmation of what the user did: a menu or a banner settles with a little bounce.
    static let confirm = animation(.confirm)
    /// A playful swap of two controls in one place, such as Send and mic.
    static let playful = animation(.playful)
    /// A small accent that pops in, such as the quote icon of a swipe.
    static let pop = animation(.pop)
    /// Something shows or hides in place, without moving far: rows that just arrived fade in.
    static let fade = animation(.fade)
    /// A value moves to its next value from where it is drawn now: the fill of an upload ring.
    static let progress = animation(.progress)

    /// One steady turn per second, again and again: the dotted ring of a message that is being sent. Not a spring,
    /// because a turn has no end to settle on.
    static let turn = Animation.linear(duration: MotionPreset.turnSeconds).repeatForever(autoreverses: false)

    /// Three dots that pulse one after the other, a loop of 1.5 s (spec 5.3): the working line. Drawn frame by frame
    /// from `WaveLoop` while the dots are in view (`WaveDots`), so it stops where nobody sees it.
    static let wave = WaveLoop.workingDots

    /// The frames a loop drawn from time is drawn on (`wave`, a turning ring): 30 a second, plenty for a soft pulse or
    /// a turn, and none at all while `paused`.
    static func loopFrames(paused: Bool) -> AnimationTimelineSchedule {
        .animation(minimumInterval: 1.0 / 30, paused: paused)
    }

    /// The press of a button (`PressLook`): no animation while the finger lands, a fade when it lifts.
    static func press(isPressed: Bool) -> Animation? {
        PressLook.motion(isPressed: isPressed).map(animation)
    }

    /// `body` with `animation`, then `completion` once the movement has logically finished (a spring settles long
    /// after it looks done; this does not wait for that).
    static func animate(_ animation: Animation, _ body: () -> Void, completion: @escaping () -> Void) {
        withAnimation(animation, completionCriteria: .logicallyComplete, body, completion: completion)
    }

    private static func animation(_ preset: MotionPreset) -> Animation {
        .spring(response: preset.response, dampingFraction: preset.dampingRatio)
    }
}

extension View {
    /// The press look of the app's button styles: dimmed in the same frame as the touch, faded back on release. Only
    /// the opacity takes the animation, nothing else in the label.
    func pressLook(_ isPressed: Bool) -> some View {
        animation(Motion.press(isPressed: isPressed)) { $0.opacity(PressLook.opacity(isPressed: isPressed)) }
    }
}

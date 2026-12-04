import Foundation

/// A row of dots that pulse one after the other, again and again (chat feel spec 5.3): the working line's three dots.
/// Each dot changes its opacity (40 % to 100 %) and its size together. The loop is cut into steps of 0.15 s, so 1.5 s
/// is ten steps: each dot rises for two steps and falls for two, the next dot starts two steps after the one before
/// (it rises while that one falls, which makes the wave), and after the last dot all rest for the two steps left.
///
/// Not a spring and not a SwiftUI curve: the app draws the dots from `level(of:at:)` on a timeline that runs only
/// while the dots are in view, so the loop costs nothing when nobody sees it.
public struct WaveLoop: Equatable, Sendable {
    /// The working line's dots: three, steps of 0.15 s, a loop of 1.5 s.
    public static let workingDots = WaveLoop(dots: 3, step: 0.15, stepsPerLoop: 10)

    /// The opacity of a dot at rest and at the top of its pulse.
    public static let restingOpacity = 0.4
    /// The size of a dot at rest, as a share of its full size.
    public static let restingScale = 0.7
    /// Steps a dot rises, and again falls; also the steps between the starts of two dots.
    static let stepsPerHalfPulse = 2.0

    public let dots: Int
    /// Seconds per step.
    public let step: TimeInterval
    public let stepsPerLoop: Int

    /// Seconds per loop.
    public var loop: TimeInterval { step * Double(stepsPerLoop) }

    /// How far `dot` (0 is the first) is lifted at `time` seconds on any steady clock: 0 at rest, 1 at the top. Smooth
    /// at both ends, so a dot never snaps.
    public func level(of dot: Int, at time: TimeInterval) -> Double {
        let inLoop = time.truncatingRemainder(dividingBy: loop)
        let phase = (inLoop < 0 ? inLoop + loop : inLoop) / step - Double(dot) * Self.stepsPerHalfPulse
        guard phase > 0, phase < 2 * Self.stepsPerHalfPulse else { return 0 }
        let rise = 1 - abs(phase / Self.stepsPerHalfPulse - 1)
        return rise * rise * (3 - 2 * rise)
    }

    /// The dot's opacity at `time`: 40 % at rest, 100 % at the top.
    public func opacity(of dot: Int, at time: TimeInterval) -> Double {
        Self.restingOpacity + (1 - Self.restingOpacity) * level(of: dot, at: time)
    }

    /// The dot's size at `time`, as a share of its full size.
    public func scale(of dot: Int, at time: TimeInterval) -> Double {
        Self.restingScale + (1 - Self.restingScale) * level(of: dot, at: time)
    }
}

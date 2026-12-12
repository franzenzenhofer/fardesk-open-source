import Foundation

/// What the upload ring of a picture draws (chat feel spec 5.2): one arc on a faint track, from the first frame to the
/// last, so nothing is swapped and nothing jumps.
///
/// While the total is unknown the arc has a fixed length and turns, one turn a second (the speed of `Motion.turnAngle`).
/// Once the total is known the arc runs on at that speed to the top of the ring and stops there, never turning back,
/// while its length moves from what it shows to the share sent. The app moves the length with the progress preset
/// (0.2 s), which always starts from the value drawn now, so quick updates never jump.
///
/// Times are seconds on any steady clock; angles are degrees clockwise from the top.
public struct UploadRingFace: Equatable, Sendable {
    /// The length of the turning arc while the total is unknown, as a share of the ring.
    public static let turningArc = 0.25
    /// Seconds per turn: the same speed as the dotted ring of a message on its way.
    public static let turnSeconds = MotionPreset.turnSeconds

    /// The length the arc moves to, as a share of the ring: the turning arc while the total is unknown, else the
    /// share sent (0 to 1).
    public private(set) var fill: Double
    /// The time the turn counts from: the angle is 0 there.
    private var turnStart: TimeInterval
    /// Where the turn stops: the top of the ring the arc reaches next after the total became known. Nil while the
    /// total is unknown.
    private var stopAngle: Double?

    /// A ring that appears at `now`: turning when `fraction` is nil, at rest on the top when it is known.
    public init(fraction: Double?, at now: TimeInterval) {
        fill = Self.length(fraction)
        turnStart = now
        stopAngle = fraction == nil ? nil : 0
    }

    /// The transfer counted more (or the total became known, or unknown again) at `now`.
    public mutating func update(fraction: Double?, at now: TimeInterval) {
        let angle = angle(at: now)
        fill = Self.length(fraction)
        if fraction == nil {
            // Turning again goes on from where the arc stands.
            stopAngle = nil
            turnStart = now - angle / 360 * Self.turnSeconds
        } else if stopAngle == nil {
            stopAngle = (angle / 360).rounded(.up) * 360
        }
    }

    /// The arc's start at `now`.
    public func angle(at now: TimeInterval) -> Double {
        let turned = (now - turnStart) / Self.turnSeconds * 360
        return stopAngle.map { min(turned, $0) } ?? turned
    }

    /// True while the arc still turns at `now`: the total is unknown, or the arc has not reached the top yet.
    public func turns(at now: TimeInterval) -> Bool {
        guard let stopAngle else { return true }
        return angle(at: now) < stopAngle
    }

    /// When the arc reaches the top and stops; nil while the total is unknown.
    public var stopsAt: TimeInterval? {
        stopAngle.map { turnStart + $0 / 360 * Self.turnSeconds }
    }

    private static func length(_ fraction: Double?) -> Double {
        fraction.map { min(max($0, 0), 1) } ?? turningArc
    }
}

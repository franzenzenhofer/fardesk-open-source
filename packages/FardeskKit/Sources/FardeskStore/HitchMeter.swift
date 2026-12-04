import Foundation

/// The arithmetic of the scroll hitch meter (round 12 row 1.1): display frames in, totals out. A hitch is the time a
/// frame came later than the display expected it: the interval from one frame to the next, minus the duration the
/// display promised for the first of them. The app feeds it one frame per display refresh while the owner scrolls and
/// reads the summary when the scroll rests. No UIKit here, so the numbers are tested.
public struct HitchMeter: Sendable {
    /// Lateness up to this is clock noise, not a hitch.
    public static let tolerance: TimeInterval = 0.001

    /// One scroll from the first finger phase until it rested.
    public struct Summary: Equatable, Sendable {
        public let scrollSeconds: Double
        public let hitchMs: Double
        /// The longest time from one frame to the next.
        public let worstFrameMs: Double
        public let frames: Int

        public init(scrollSeconds: Double, hitchMs: Double, worstFrameMs: Double, frames: Int) {
            self.scrollSeconds = scrollSeconds
            self.hitchMs = hitchMs
            self.worstFrameMs = worstFrameMs
            self.frames = frames
        }

        /// The hitch time ratio: milliseconds of hitch per second of scrolling (0 for a scroll without time).
        public var hitchMsPerSecond: Double { scrollSeconds > 0 ? hitchMs / scrollSeconds : 0 }

        /// The line of the "ui" event.
        public var eventText: String {
            "scroll: \(String(format: "%.2f", scrollSeconds)) s, hitch \(Int(hitchMs.rounded())) ms "
                + "(\(String(format: "%.1f", hitchMsPerSecond)) ms/s), worst frame \(Int(worstFrameMs.rounded())) ms, \(frames) frames"
        }
    }

    private var first: TimeInterval?
    private var last: (time: TimeInterval, expected: TimeInterval)?
    private var hitch: TimeInterval = 0
    private var worst: TimeInterval = 0
    private var frames = 0

    public init() {}

    public var isRunning: Bool { first != nil }

    /// One display frame: `time` is when it started (the display link's timestamp), `expected` how long the display
    /// meant it to last (target timestamp minus timestamp).
    public mutating func frame(at time: TimeInterval, expected: TimeInterval) {
        if first == nil { first = time }
        if let last {
            let interval = time - last.time
            let late = interval - last.expected
            if late > Self.tolerance { hitch += late }
            worst = max(worst, interval)
            frames += 1
        }
        last = (time, expected)
    }

    /// The summary of the scroll so far, and a fresh meter. Nil when fewer than two frames came (nothing to compare).
    public mutating func finish() -> Summary? {
        defer { self = HitchMeter() }
        guard let first, let last, frames > 0 else { return nil }
        return Summary(scrollSeconds: last.time - first, hitchMs: hitch * 1000, worstFrameMs: worst * 1000, frames: frames)
    }
}

/// Every scroll added up, for a test that swipes many times and reads one total at the end.
public struct HitchTotals: Equatable, Sendable {
    public private(set) var scrolls = 0
    public private(set) var scrollSeconds = 0.0
    public private(set) var hitchMs = 0.0
    public private(set) var worstFrameMs = 0.0
    public private(set) var frames = 0

    public init() {}

    public mutating func add(_ summary: HitchMeter.Summary) {
        scrolls += 1
        scrollSeconds += summary.scrollSeconds
        hitchMs += summary.hitchMs
        worstFrameMs = max(worstFrameMs, summary.worstFrameMs)
        frames += summary.frames
    }

    public var hitchMsPerSecond: Double { scrollSeconds > 0 ? hitchMs / scrollSeconds : 0 }
}

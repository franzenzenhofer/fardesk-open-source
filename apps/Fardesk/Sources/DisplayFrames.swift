import FardeskStore
import QuartzCore
import SwiftUI
#if os(macOS)
import AppKit
#endif

/// A display link on the main run loop, in the common modes so it also ticks while a finger scrolls. It runs only
/// between `start` and `stop`: nothing ticks while nobody measures.
@MainActor
final class DisplayFrames: NSObject {
    private var link: CADisplayLink?
    private let once: Bool
    private let onFrame: @MainActor (CADisplayLink) -> Void
    /// The one-shot links of `next` stay referenced here until a later call drops the finished ones: a link releases
    /// its target when it stops, and that must not free the object while its own callback still runs.
    private static var oneShots: [DisplayFrames] = []

    init(once: Bool = false, onFrame: @escaping @MainActor (CADisplayLink) -> Void) {
        self.once = once
        self.onFrame = onFrame
    }

    var isRunning: Bool { link != nil }

    /// False when there is no display to follow (a Mac without a main screen).
    @discardableResult
    func start() -> Bool {
        guard link == nil else { return true }
        #if os(iOS)
        let made: CADisplayLink? = CADisplayLink(target: self, selector: #selector(tick))
        #else
        let made = NSScreen.main?.displayLink(target: self, selector: #selector(tick))
        #endif
        guard let made else { return false }
        made.add(to: .main, forMode: .common)
        link = made
        return true
    }

    func stop() {
        link?.invalidate()
        link = nil
    }

    @objc private func tick(_ link: CADisplayLink) {
        if once { stop() }
        onFrame(link)
    }

    /// Runs `body` once, on the next display frame: after the update that is being made now was laid out and
    /// committed. Without a display it runs on the next turn of the main actor.
    static func next(_ body: @escaping @MainActor @Sendable () -> Void) {
        oneShots.removeAll { !$0.isRunning }
        let frames = DisplayFrames(once: true) { _ in body() }
        guard frames.start() else {
            Task { @MainActor in body() }
            return
        }
        oneShots.append(frames)
    }
}

/// The scroll hitch meter of the chat feed (round 12 row 1.1): from the first finger phase until the scroll rests, a
/// display link feeds every frame to `HitchMeter`; at rest one "ui" event says scroll seconds, hitch milliseconds,
/// hitch per second of scrolling and the worst frame. A scroll the app makes itself (`.animating`) starts nothing.
@MainActor
final class ScrollHitchWatch {
    private var meter = HitchMeter()
    private lazy var frames = DisplayFrames { [weak self] link in
        self?.meter.frame(at: link.timestamp, expected: link.targetTimestamp - link.timestamp)
    }

    func phaseChanged(to phase: ScrollPhase, model: AppModel) {
        switch phase {
        case .tracking, .interacting, .decelerating:
            guard !frames.isRunning, frames.start() else { return }
            ChatSignposts.begin(.scroll)
        case .idle:
            stop(model: model)
        default:
            break
        }
    }

    /// The scroll rested (or the screen went away during it): report what was measured.
    func stop(model: AppModel) {
        guard frames.isRunning else { return }
        frames.stop()
        ChatSignposts.end(.scroll)
        guard let summary = meter.finish() else { return }
        model.recordEvent("ui", summary.eventText)
        #if DEBUG
        TapClockResults.shared.add(summary)
        #endif
    }
}

#if DEBUG
extension TapClockResults {
    /// The last scroll and the total of every scroll since launch, in whole milliseconds, for the UI tests.
    func add(_ summary: HitchMeter.Summary) {
        hitchTotals.add(summary)
        values["hitch.last.ms"] = Int(summary.hitchMs.rounded())
        values["hitch.last.scroll.ms"] = Int((summary.scrollSeconds * 1000).rounded())
        values["hitch.last.worst.ms"] = Int(summary.worstFrameMs.rounded())
        values["hitch.total.ms"] = Int(hitchTotals.hitchMs.rounded())
        values["hitch.total.scroll.ms"] = Int((hitchTotals.scrollSeconds * 1000).rounded())
        values["hitch.total.worst.ms"] = Int(hitchTotals.worstFrameMs.rounded())
        values["hitch.total.frames"] = hitchTotals.frames
        values["hitch.total.scrolls"] = hitchTotals.scrolls
    }
}
#endif

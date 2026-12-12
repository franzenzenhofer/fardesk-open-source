import FardeskStore
import Foundation
import Observation
import SwiftUI

/// Measures, inside the app, how long a tap takes to its first visible change: the tap handler stamps the time,
/// the screen's `onAppear` reports it as an event (`fardesk events` shows "ui" rows with the milliseconds).
/// The number is the real one; a UI test's own stopwatch also counts XCUITest's waiting for the app to be idle.
/// In DEBUG builds the last number of each tap is also readable by UI tests (see `TapClockProbe`).
/// Round 12 adds the chat's own clocks next to these (`FeedMeasures`): "session.rows" (tap to rows drawn) and
/// "send.bubble" (tap on Send to the own bubble on screen) also run a signpost interval for Instruments.
@MainActor
enum TapClock {
    private static var stamps = TapStamps()

    static func start(_ key: String) {
        stamps.start(key, at: Date())
        Breadcrumbs.mark("tap \(key)")
        if let interval = signpost(key) { ChatSignposts.begin(interval) }
    }

    /// When `key` was tapped, while its measurement is open.
    static func started(_ key: String) -> Date? { stamps.started(key) }

    /// Starts `key` at the moment the kernel started this process, so "launch to first session row" counts the
    /// whole cold start, not only the part after SwiftUI is up.
    static func startAtProcessLaunch(_ key: String) {
        stamps.start(key, at: processStart)
    }

    private static let processStart: Date = {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, getpid()]
        guard sysctl(&mib, u_int(mib.count), &info, &size, nil, 0) == 0 else { return Date() }
        let started = info.kp_proc.p_un.__p_starttime
        return Date(timeIntervalSince1970: Double(started.tv_sec) + Double(started.tv_usec) / 1_000_000)
    }()

    /// Reports the time since `start(key)` once; a screen that appears without a tap reports nothing.
    static func finish(_ key: String, model: AppModel) {
        finish(key, as: "tap to first visible change", model: model)
    }

    /// Reports the time since `start(key)` once as "<key>: <what>". A stamp older than `maxAge` belonged to a tap whose
    /// screen never got that far (it was left first): it is dropped, not reported (`TapStamps`).
    static func finish(_ key: String, as what: String, model: AppModel, maxAge: TimeInterval = TapStamps.maxAge) {
        if let interval = signpost(key) { ChatSignposts.end(interval) }
        guard let started = stamps.take(key, now: Date(), maxAge: maxAge) else { return }
        model.recordEvent("ui", "\(key): \(what)", since: started)
        record(key, Date().timeIntervalSince(started) * 1000)
    }

    /// The last value of `key` for the UI tests (DEBUG only; nothing in a Release build).
    static func record(_ key: String, _ value: Double) {
        #if DEBUG
        TapClockResults.shared.values[key] = Int(value.rounded())
        #endif
    }

    /// One more of `key` for the UI tests, a count instead of a time (DEBUG only): the demo's calls of the flow tour.
    static func count(_ key: String) {
        #if DEBUG
        TapClockResults.shared.values[key, default: 0] += 1
        #endif
    }

    private static func signpost(_ key: String) -> ChatSignposts.Interval? {
        switch key {
        case "session.rows": .chatOpen
        case "send.bubble": .send
        default: nil
        }
    }
}

#if DEBUG
/// The last measured milliseconds per tap, for the UI tests.
@MainActor
@Observable
final class TapClockResults {
    static let shared = TapClockResults()
    var values: [String: Int] = [:]
    /// Every scroll of the feed since launch (see `ScrollHitchWatch`).
    @ObservationIgnored var hitchTotals = HitchTotals()
}

/// One invisible accessibility element per measured tap: identifier `tapclock-<name>`, label = milliseconds; and the
/// feed's size audit (`FeedSizeAudit`: `feed-size-checks`, `feed-size-misses`). UI tests assert on these numbers, not
/// on their own stopwatch.
struct TapClockProbe: View {
    private var entries: [(id: String, value: Int)] {
        TapClockResults.shared.values.sorted(by: { $0.key < $1.key }).map { ("tapclock-\($0.key)", $0.value) }
            + FeedSizeAudit.shared.entries
    }

    var body: some View {
        VStack {
            ForEach(entries, id: \.id) { id, value in
                Color.clear
                    .frame(width: 1, height: 1)
                    .accessibilityElement()
                    // Verbatim: a localized label writes 1234 as "1,234", which no test can read as a number.
                    .accessibilityLabel(Text(verbatim: "\(value)"))
                    .accessibilityIdentifier(id)
            }
        }
        .allowsHitTesting(false)
    }
}
#endif

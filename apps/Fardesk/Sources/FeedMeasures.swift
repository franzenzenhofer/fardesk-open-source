import FardeskStore
import SwiftUI

/// The chat's own numbers (round 12 row 1.1), kept apart from `FeedView`'s scroll design. Each one ends on the next
/// display frame after the layout or update that completes it, and is reported as a "ui" event; DEBUG builds also show
/// the last value to the UI tests (`TapClockProbe`, identifier `tapclock-<key>`).
/// - "session.rows": tap on a list row until the first layout of the feed with rows (`FeedFrameMarks`), then a frame.
/// - "send.bubble": tap on Send until the feed grew and rests on its end, then a frame.
/// - "event.row": a streamed row arrived (`FeedBox.noteStreamed`) until the first render that holds it is on screen.
/// - "memory.mb": the app's physical footprint when a chat's rows are drawn.
/// - Scrolling: `ScrollHitchWatch`.
@MainActor
final class FeedMeasures {
    /// A tap older than this did not lead to this chat's rows (the owner left before they came): not reported.
    static let tapMaxAge: TimeInterval = 60

    private var marks = FeedFrameMarks()
    private var sendTapped: Date?
    private var rowReports = WorstOfReport()
    private let hitches = ScrollHitchWatch()

    func appeared(_ box: FeedBox) {
        box.isOnScreen = true
    }

    func disappeared(_ box: FeedBox, model: AppModel) {
        box.isOnScreen = false
        hitches.stop(model: model)
        if let held = rowReports.flush() { Self.report(held, model: model) }
    }

    func measured(from old: FeedPinning.Viewport, to new: FeedPinning.Viewport, model: AppModel) {
        // The send starts at the tap, which always comes before the outbox adds the row: the layout that grows the
        // feed is never missed, whatever order SwiftUI runs `onChange` and the geometry action in.
        if let tapped = TapClock.started("send.bubble"), tapped != sendTapped {
            sendTapped = tapped
            marks.sent(at: tapped)
        }
        for mark in marks.measured(from: old, to: new, at: Date()) {
            switch mark {
            case .rowsDrawn:
                DisplayFrames.next {
                    TapClock.finish("session.rows", as: "tap to rows drawn", model: model, maxAge: Self.tapMaxAge)
                    Self.reportMemory(model: model)
                }
            case .bubbleOnScreen:
                DisplayFrames.next { TapClock.finish("send.bubble", as: "tap on Send to own bubble on screen", model: model) }
            }
        }
    }

    /// The feed view drew the rows of revision `drawn`: when a streamed row is part of them, the time from its arrival
    /// to the next frame.
    func feedChanged(_ box: FeedBox, drawn: Int, model: AppModel) {
        guard box.waitsForDraw(of: drawn) else { return }
        DisplayFrames.next { [self] in
            let now = Date()
            guard let waited = box.takeStreamed(drawnAt: now) else { return }
            TapClock.record("event.row", waited * 1000)
            if let due = rowReports.add(waited, at: now) { Self.report(due, model: model) }
        }
    }

    func phaseChanged(to phase: ScrollPhase, model: AppModel) {
        hitches.phaseChanged(to: phase, model: model)
    }

    private static func report(_ rows: WorstOfReport.Report, model: AppModel) {
        model.recordEvent("ui", "event.row: stream event to row drawn, worst of \(rows.count)", since: Date().addingTimeInterval(-rows.worst))
    }

    private static func reportMemory(model: AppModel) {
        guard let megabytes = MemoryFootprint.megabytes() else { return }
        model.recordEvent("ui", "memory.mb: \(Int(megabytes.rounded())) MB physical footprint, chat rows drawn")
        TapClock.record("memory.mb", megabytes)
    }
}

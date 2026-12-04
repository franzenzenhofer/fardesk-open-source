import Foundation
@testable import FardeskStore
import Testing

/// When a place's notice is on screen (chat feel spec 5.5): about 4 s for a done or info notice, until replaced or
/// dismissed for the others, and a new notice always replaces the current one with its own time.
struct NoticeClockTests {
    private let copied = ActionFeedback(text: "Copied the message", state: .info)
    private let done = ActionFeedback.succeeded("stop the chat", machine: "Linux")
    private let running = ActionFeedback.running("end the chat", machine: "Linux")
    private let failed = ActionFeedback.failed("stop the chat", machine: "Linux", reason: "gone")
    private let opens = ActionFeedback(text: "Fix it started a helper", state: .info, opens: SessionRef(machineID: UUID(), sessionID: "helper"))

    @Test func nothingShowsBeforeTheFirstNotice() {
        #expect(NoticeClock().decision(at: 10) == NoticeDecision(notice: nil, nextChange: nil))
    }

    /// (notice, seconds after it came in, on screen, next change): show and hold.
    @Test func aNoticeHoldsItsTime() {
        let table: [(ActionFeedback, TimeInterval, Bool, TimeInterval?)] = [
            (copied, 0, true, 104), (copied, 3.99, true, 104), (copied, 4, false, nil), (copied, 60, false, nil),
            (done, 2, true, 104), (done, 4, false, nil),
            (running, 4, true, nil), (running, 600, true, nil),
            (failed, 4, true, nil), (failed, 600, true, nil),
            (opens, 4, true, nil), (opens, 600, true, nil),
        ]
        for (notice, after, shown, next) in table {
            var clock = NoticeClock()
            clock.show(notice, at: 100)
            let decision = clock.decision(at: 100 + after)
            #expect((decision.notice == notice) == shown, "\(notice.text) after \(after) s")
            #expect(decision.nextChange == next, "\(notice.text) after \(after) s")
        }
        #expect(NoticeClock.onScreen == 4)
    }

    @Test func aNewNoticeReplacesTheCurrentOneWithItsOwnTime() {
        var clock = NoticeClock()
        clock.show(copied, at: 100)
        clock.show(done, at: 103)
        #expect(clock.decision(at: 103).notice == done, "the new one at once, in its place")
        #expect(clock.decision(at: 106.9) == NoticeDecision(notice: done, nextChange: 107), "its own 4 s from its start")
        #expect(clock.decision(at: 107).notice == nil)
        // A running notice that is replaced by its result: the result goes by itself.
        clock.show(running, at: 200)
        clock.show(done, at: 230)
        #expect(clock.decision(at: 233).notice == done)
        #expect(clock.decision(at: 234).notice == nil)
        // A failure that is replaced by a copy: the copy goes, the failure does not come back.
        clock.show(failed, at: 300)
        clock.show(copied, at: 310)
        #expect(clock.decision(at: 314).notice == nil)
    }

    @Test func aDismissedNoticeIsGoneAtOnce() {
        var clock = NoticeClock()
        clock.show(failed, at: 0)
        clock.dismiss()
        #expect(clock.decision(at: 0) == NoticeDecision(notice: nil, nextChange: nil))
        #expect(clock.notice == nil)
    }

    @Test func onlyDoneAndInfoNoticesWithoutAChatToOpenGoByThemselves() {
        #expect(NoticeClock.goesByItself(copied) && NoticeClock.goesByItself(done))
        #expect(!NoticeClock.goesByItself(running) && !NoticeClock.goesByItself(failed) && !NoticeClock.goesByItself(opens))
    }
}

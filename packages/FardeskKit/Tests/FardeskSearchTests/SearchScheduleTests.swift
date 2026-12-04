import FardeskSearch
import Foundation
import Testing

@Suite("When a typed query runs: at once without a result, then one 0.1 s timer")
struct SearchScheduleTests {
    private let start = Date(timeIntervalSince1970: 1_800_000_000)
    private func at(_ ms: Double) -> Date { start.addingTimeInterval(ms / 1000) }

    /// The step, with the timer's end in whole milliseconds after the start (dates in seconds are not exact).
    private func step(_ step: SearchSchedule.Step) -> String {
        guard case .wait(let until) = step else { return String(describing: step) }
        return "wait \(Int((until.timeIntervalSince(start) * 1000).rounded()))"
    }

    @Test("Without a result every key runs at once, so no wrong \"no results\" flashes")
    func firstKeysRunAtOnce() {
        var schedule = SearchSchedule()
        #expect(schedule.typed("b", at: at(0)) == .runNow)
        #expect(schedule.typed("bi", at: at(30)) == .runNow, "the first search has not answered yet")
        #expect(schedule.deadline == nil)
    }

    @Test("With a result one timer collects the keys and is not restarted per key")
    func oneTimer() {
        var schedule = SearchSchedule()
        _ = schedule.typed("b", at: at(0))
        schedule.showedResult()
        #expect(step(schedule.typed("bi", at: at(200))) == "wait 300")
        #expect(schedule.typed("bil", at: at(250)) == .keepWaiting)
        #expect(schedule.typed("bill", at: at(290)) == .keepWaiting)
        #expect(schedule.deadline.map { step(.wait(until: $0)) } == "wait 300", "not moved by the later keys")
        schedule.timerFired()
        #expect(schedule.deadline == nil)
        #expect(step(schedule.typed("billi", at: at(310))) == "wait 410", "the next key starts the next timer")
    }

    @Test("Clearing the field forgets the result: the next words run at once again")
    func clear() {
        var schedule = SearchSchedule()
        _ = schedule.typed("b", at: at(0))
        schedule.showedResult()
        _ = schedule.typed("bi", at: at(10))
        #expect(schedule.typed("", at: at(20)) == .clear)
        #expect(schedule.typed("  ", at: at(25)) == .clear)
        #expect(!schedule.hasResult && schedule.deadline == nil)
        #expect(schedule.typed("w", at: at(30)) == .runNow)
        #expect(SearchSchedule.coalescing == 0.1)
    }
}

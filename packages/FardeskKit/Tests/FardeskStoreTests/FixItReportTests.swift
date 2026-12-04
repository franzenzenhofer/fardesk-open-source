import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

struct FixItReportTests {
    private let helper = SessionRef(machineID: UUID(), sessionID: "helper")

    private func session(_ status: String, summary: String = "", background: Int = 0) throws -> SessionSummary {
        try Fixtures.session("working", overriding: ["id": "helper", "status": status, "summary": summary, "background": background])
    }

    @Test func aHelperThatWorkedThenRestedReportsItsLastLine() throws {
        var watch = FixItWatch(helper: helper)
        #expect(watch.update(with: nil) == .wait, "not listed yet: the start has not arrived")
        #expect(watch.update(with: try session("working", summary: "Looking")) == .wait)
        #expect(watch.update(with: try session("idle", summary: "Found it.\n\nThe tab waited for a dialog.\n")) == .report("Fix it: The tab waited for a dialog."))
    }

    @Test func aHelperThatNeverWorkedIsNotReportedWhileItIsIdle() throws {
        var watch = FixItWatch(helper: helper)
        #expect(watch.update(with: try session("idle", summary: "Ready")) == .wait)
    }

    @Test func backgroundWorkCountsAsWorkingAndHoldsTheReport() throws {
        var watch = FixItWatch(helper: helper)
        #expect(watch.update(with: try session("idle", summary: "Started a job", background: 1)) == .wait)
        #expect(watch.update(with: try session("idle", summary: "Job done")) == .report("Fix it: Job done"))
    }

    @Test func aStoppedHelperReportsAtOnceAndWithoutLineSaysSo() throws {
        var withLine = FixItWatch(helper: helper)
        #expect(withLine.update(with: try session("ended", summary: "Closed the dialog")) == .report("Fix it: Closed the dialog"))
        var without = FixItWatch(helper: helper)
        #expect(without.update(with: try session("ended")) == .report("Fix it ended without a result."))
    }

    @Test func aHelperThatVanishesAfterBeingSeenEndedWithoutAResult() throws {
        var watch = FixItWatch(helper: helper)
        _ = watch.update(with: try session("working"))
        #expect(watch.update(with: nil) == .report("Fix it ended without a result."))
    }
}

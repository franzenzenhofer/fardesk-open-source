import FardeskFixtures
import FardeskModels
import Foundation
@testable import FardeskStore
import Testing

/// Ticket 248: the steps row is live (spinner and step name) only while it is the chat's last row with nothing of the
/// owner's on its way; with the owner's message below it shows its count alone, and the dots name the step.
struct StepsLookTests {
    private func steps(_ count: Int, _ fixture: String) throws -> FeedSteps {
        guard case .tool(let tool) = try Fixtures.activity(fixture) else { throw FixtureShapeError() }
        return FeedSteps(count: count, latest: FeedToolRow(tool: tool))
    }

    private func item(_ block: FeedBlock) -> FeedItem {
        FeedItem(block: block, delivered: [], style: FeedRowFixtures.style) { _ in [] }
    }

    @Test func theLookFollowsTheFourStates() {
        let table: [(isRunning: Bool, isLastRow: Bool, hasPending: Bool, look: StepsLook, why: String)] = [
            (true, true, false, .live, "a step runs and nothing is below it"),
            (true, false, false, .history, "a step runs and an own row is below it"),
            (true, true, true, .history, "a step runs and a message is on its way"),
            (false, true, false, .finished, "between two steps"),
            (false, false, true, .finished, "the turn ended"),
        ]
        for row in table {
            #expect(StepsLook.look(isRunning: row.isRunning, isLastRow: row.isLastRow, hasPending: row.hasPending) == row.look, "\(row.why)")
        }
    }

    @Test func historyShowsTheCountAloneSoTheStepsWordsShowOnce() throws {
        let three = try steps(3, "toolRunning")
        #expect(StepsLook.text(three, look: .live) == three.text)
        #expect(StepsLook.text(three, look: .history) == "3 steps")
        #expect(StepsLook.text(try steps(1, "toolRunning"), look: .history) == "1 step")
        #expect(StepsLook.text(three, look: .finished) == three.text)
        #expect(!StepsLook.text(three, look: .history).contains(three.latestText))
    }

    @Test func theDotsNameOnlyAStepThatRunsAboveTheOwnersRows() throws {
        let running = item(.steps(id: "s", steps: try steps(3, "toolRunning")))
        let done = item(.steps(id: "d", steps: try steps(3, "toolOk")))
        let own = item(.user(id: "u", text: "and this too", files: [], sentAt: .distantPast))
        let answer = item(.assistant(id: "a", text: "On it."))
        let name = "Running swift test..."
        #expect(StepsLook.runningStepAboveOwnRows([answer, running, own]) == name)
        #expect(StepsLook.runningStepAboveOwnRows([running, own, own]) == name, "two own rows below")
        #expect(StepsLook.runningStepAboveOwnRows([answer, running]) == nil, "nothing below: the row is the sign")
        #expect(StepsLook.runningStepAboveOwnRows([done, own]) == nil, "no step runs")
        #expect(StepsLook.runningStepAboveOwnRows([running, answer, own]) == nil, "an answer came after the step")
        #expect(StepsLook.runningStepAboveOwnRows([own]) == nil)
        #expect(StepsLook.runningStepAboveOwnRows([]) == nil)
    }
}

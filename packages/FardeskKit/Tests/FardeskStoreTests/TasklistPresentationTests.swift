import FardeskFixtures
import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

@Suite("Tasklist presentation (#148)")
struct TasklistPresentationTests {
    private typealias Item = [String: any Sendable]

    private func session(tasks: [Item]) throws -> SessionSummary {
        try Fixtures.session("withTasks", overriding: ["tasks": tasks])
    }

    @Test func countsCompletedOfTotalAndNamesTheItemInProgress() throws {
        let presentation = try #require(TasklistPresentation(session: try Fixtures.session("withTasks")))
        #expect(presentation.title == "Tasks 2 of 4")
        #expect(presentation.current == "Running the tests", "the present-tense form wins")
        #expect(presentation.barText == "Tasks 2 of 4 · Running the tests")
        #expect(presentation.items.map(\.id) == ["1", "2", "3", "4"])
        #expect(presentation.items.map(\.status) == [.completed, .completed, .inProgress, .pending])
    }

    @Test func fallsBackToTheSubjectAndToNoCurrentLine() throws {
        let working = try #require(TasklistPresentation(session: try session(tasks: [
            ["id": "1", "subject": "Write the parser", "status": "in_progress"],
            ["id": "2", "subject": "Ship", "status": "pending"],
        ])))
        #expect(working.title == "Tasks 0 of 2" && working.current == "Write the parser")
        let finished = try #require(TasklistPresentation(session: try session(tasks: [["id": "1", "subject": "Done", "status": "completed"]])))
        #expect(finished.current == nil && finished.barText == "Tasks 1 of 1")
    }

    @Test func isAbsentWithoutTasks() throws {
        #expect(TasklistPresentation(session: try Fixtures.session("working")) == nil)
        #expect(TasklistPresentation(session: try session(tasks: [])) == nil)
    }

    @Test func anUnknownStateDecodesAndCountsAsOpen() throws {
        let presentation = try #require(TasklistPresentation(session: try session(tasks: [["id": "1", "subject": "Odd", "status": "blocked"]])))
        #expect(presentation.items.first?.status == .unknown && presentation.title == "Tasks 0 of 1")
    }

    @Test func sheetSectionsAreNowOpenDoneAndSkipTheEmptyOnes() throws {
        let full = try #require(TasklistPresentation(session: try session(tasks: [
            ["id": "1", "subject": "A", "status": "completed"],
            ["id": "2", "subject": "B", "status": "pending"],
            ["id": "3", "subject": "C", "status": "in_progress"],
            ["id": "4", "subject": "D", "status": "blocked"],
        ])))
        #expect(full.sections.map(\.title) == ["Now", "Open", "Done"])
        #expect(full.sections.map { $0.tasks.map(\.id) } == [["3"], ["2", "4"], ["1"]])
        let onlyOpen = try #require(TasklistPresentation(session: try session(tasks: [["id": "1", "subject": "A", "status": "pending"]])))
        #expect(onlyOpen.sections.map(\.title) == ["Open"])
    }

    @Test func theMachineFeatureIsNamedTasklist() {
        #expect(MachineFeature.tasklist.rawValue == "tasklist")
    }
}

import FardeskDemo
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The repair of the phone's own search index through the one engine (#557). The real index and its rebuild are tested
/// in `SearchFieldStateTests`; here the engine's rules for a target no computer can reach.
@MainActor
struct RepairSearchTests {
    private func model(rebuild: @escaping @MainActor () async -> Bool, check: @escaping @MainActor () -> RepairVerdict) async throws -> AppModel {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        await model.start()
        model.searchRepairer = SearchRepairer(rebuild: rebuild, check: check)
        return model
    }

    @Test func theSearchIsAboutNoComputerAndNoChat() {
        #expect(RepairTarget.search.machineID == nil && RepairTarget.search.chat == nil)
    }

    @Test func aRebuildThatFailsEndsWithWhatItFoundAndStartsNoHelper() async throws {
        let model = try await model(rebuild: { false }, check: { .blocked("the search index could not be opened (disk full)") })
        defer { model.endDemo() }
        let chats = model.state.machines.flatMap(\.sessions).count
        model.repair(.search)
        let run = try await RepairWait.until(model, .search, timeout: .seconds(10)) { !$0.phase.isActive }
        #expect(run.phase == .stillBlocked(
            "Fresh check before any step: the search index could not be opened (disk full). The app tried itself and it failed: rebuilding the search index did not work."))
        #expect(run.lastHelper == nil, "no computer can reach the phone's index: no helper, no Coordinator")
        #expect(model.state.machines.flatMap(\.sessions).count == chats, "no chat was started for it")
    }

    @Test func aSearchThatWorksIsCheckedAndNothingIsDone() async throws {
        var rebuilt = false
        let model = try await model(rebuild: { rebuilt = true; return true }, check: { .works("Search is open and up to date.") })
        defer { model.endDemo() }
        model.repair(.search)
        let run = try await RepairWait.until(model, .search, timeout: .seconds(10)) { !$0.phase.isActive }
        #expect(run.phase == .fixed("Checked: Search is open and up to date. Nothing needed repair."))
        #expect(!rebuilt && run.steps.isEmpty)
    }

    @Test func withoutASearchOnScreenFixItSaysItCannotReachIt() async throws {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        defer { model.endDemo() }
        await model.start()
        model.repair(.search)
        let run = try await RepairWait.until(model, .search, timeout: .seconds(10)) { !$0.phase.isActive }
        #expect(run.phase == .stillBlocked("Fix it cannot reach what failed from this device any more."))
    }
}

import FardeskDemo
import FardeskFixtures
import FardeskSearch
import FardeskStore
import Foundation
import Testing

/// The index file of the app: locked at first, open on the next try (#534).
@MainActor
private final class IndexFile {
    struct Locked: Error, CustomStringConvertible {
        var description: String { "the index file is locked" }
    }

    private(set) var tries = 0

    func open() throws -> SearchIndex {
        tries += 1
        if tries == 1 { throw Locked() }
        return try SearchIndex()
    }
}

@MainActor
@Suite("A list's search field is starting, ready, or an index that failed to open, with a retry (#534)")
struct SearchFieldStateTests {
    @Test("A list that has not made its field yet is starting: a normal appearance never flashes a fault")
    func startingThenReady() throws {
        let feed = SearchFeed(index: try SearchIndex(), sleep: { _ in })
        #expect(SearchFieldState.of(feed, nil).isStarting)
        let search = feed.makeSearch()
        #expect(SearchFieldState.of(feed, search).search === search)
        #expect(SearchFieldState.of(nil, nil).isStarting, "no feed yet: no field and no fault")
    }

    /// A started demo whose search index is locked at first and opens on the next try (the caller ends the demo).
    private func lockedIndex() async throws -> (AppModel, IndexFile, SearchFeed) {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20), olderChats: 12))
        await model.start()
        let file = IndexFile()
        return (model, file, SearchFeed.following(model, open: { try file.open() }, sleep: { _ in }))
    }

    @Test("An index that did not open is said, and the retry gives the same field the chats back (#534)")
    func unavailableThenRetry() async throws {
        let (model, file, feed) = try await lockedIndex()
        defer { model.endDemo() }
        #expect(feed.index == nil)
        #expect(feed.indexFailure?.contains("locked") == true)
        #expect(feed.failure == nil, "an index that did not open is no failed sync")
        let search = feed.makeSearch()
        #expect(SearchFieldState.of(feed, search).isUnavailable, "never a field that swallows typing")
        search.type("tests")
        await search.settle()
        #expect(search.result == nil && search.failure != nil, "the field says why, it does not pretend nothing matched")
        #expect(search.outcome { $0.found } == .unknown, "no index: the Coordinator draft cannot state a count (#544)")

        await feed.retry()
        #expect(file.tries == 2)
        #expect(feed.index != nil && feed.indexFailure == nil)
        #expect(SearchFieldState.of(feed, search).search === search, "the same field, one index observer")
        await search.settle()
        #expect(search.result?.sections.map(\.kind) == [.live, .stopped], "the chats the feed had went into the new index")
        #expect(search.outcome { $0.found } != .unknown, "the retry answered the words the user had typed")
    }

    @Test("Fix it on a search whose index did not open: blocked with the reason, fixed after the rebuild (#557)")
    func fixItRebuildsTheIndex() async throws {
        let (model, file, feed) = try await lockedIndex()
        defer { model.endDemo() }
        let repairer = feed.repairer()
        guard case .blocked(let reason) = repairer.check() else { Issue.record("an index that did not open checks as working"); return }
        #expect(reason.contains("locked"), "the check names why: \(reason)")
        model.searchRepairer = repairer
        model.repair(.search)
        for _ in 0..<300 where model.repairRun(for: .search)?.phase.isActive != false { try await Task.sleep(for: .milliseconds(50)) }
        let run = try #require(model.repairRun(for: .search))
        #expect(run.phase == .fixed("Rebuilt the search index. Search is open and up to date."), "\(run.phase)")
        #expect(feed.index != nil && file.tries == 2)
    }

    @Test("A retry that fails again keeps the index unavailable and keeps the reason")
    func retryFailsAgain() async {
        struct StillLocked: Error, CustomStringConvertible {
            var description: String { "still locked" }
        }
        let feed = SearchFeed(open: { throw StillLocked() }, sleep: { _ in })
        let search = feed.makeSearch()
        #expect(SearchFieldState.of(feed, search).isUnavailable)
        #expect(await feed.retry() == false)
        #expect(feed.index == nil)
        #expect(feed.indexFailure?.contains("still locked") == true)
        #expect(SearchFieldState.of(feed, search).isUnavailable)
    }
}

import FardeskDemo
import FardeskFixtures
import FardeskModels
import FardeskSearch
import FardeskStore
import Foundation
import Testing

/// Counts the syncs and holds the pause after each until the test lets it end.
private actor SyncProbe {
    private(set) var synced: [Int] = []
    private var paused: [CheckedContinuation<Void, Never>] = []
    var answer = 1

    func sync(_ machines: [MachineState]) -> Int {
        synced.append(machines.count)
        return answer
    }

    func pause() async { await withCheckedContinuation { paused.append($0) } }

    func release() {
        paused.forEach { $0.resume() }
        paused = []
    }

    func set(answer: Int) { self.answer = answer }

    var pauses: Int { paused.count }
}

/// A sync whose first run fails the way a full disk does, and whose later runs change one row.
private actor SyncFailure {
    struct DiskFull: Error, CustomStringConvertible {
        var description: String { "disk is full" }
    }

    private(set) var calls = 0

    func sync(_ machines: [MachineState]) throws -> Int {
        calls += 1
        if calls == 1 { throw DiskFull() }
        return 1
    }
}

@MainActor
@Suite("The index follows the chats on the phone: at once, then coalesced, and the fields search again")
struct SearchFeedTests {
    private func feed(_ probe: SyncProbe) throws -> SearchFeed {
        SearchFeed(index: try SearchIndex(), sync: { machines, _ in await probe.sync(machines) }, sleep: { _ in await probe.pause() })
    }

    private func machines(_ count: Int) -> [MachineState] {
        (0..<count).map { MachineState(endpoint: Fixtures.endpoint("Computer \($0)")) }
    }

    private func waitForPause(_ probe: SyncProbe) async {
        while await probe.pauses == 0 { await Task.yield() }
    }

    @Test("The first change syncs at once; the changes during the sync and the pause after it go in as one, the newest")
    func coalescing() async throws {
        let probe = SyncProbe()
        let feed = try feed(probe)
        feed.chatsChanged(machines: machines(1), browsed: [:])
        await waitForPause(probe)
        #expect(await probe.synced == [1])
        for count in 2...5 { feed.chatsChanged(machines: machines(count), browsed: [:]) }
        await probe.release()
        await waitForPause(probe)
        #expect(await probe.synced == [1, 5], "four changes, one sync, with the newest chats")
        await probe.release()
        await feed.settle()
        #expect(feed.changes == 2)
    }

    @Test("A field with a result searches again after a sync that changed rows, not after one that changed none")
    func searchesAgain() async throws {
        let probe = SyncProbe()
        let feed = try feed(probe)
        let index = try #require(feed.index)
        try await index.sync([SearchSample.chat("a", title: "Webhook retry")])
        let search = feed.makeSearch()
        search.type("webhook")
        await search.settle()
        #expect(search.result.map(SearchSample.ids) == ["a"])
        try await index.sync([])
        let machine = MachineState(endpoint: Fixtures.endpoint("Studio"))
        await probe.set(answer: 0)
        feed.chatsChanged(machines: [machine], browsed: [:])
        await waitForPause(probe)
        await search.settle()
        #expect(search.result.map(SearchSample.ids) == ["a"], "no change reported: the shown result stays")
        await probe.set(answer: 1)
        await probe.release()
        feed.chatsChanged(machines: [machine], browsed: [:])
        await waitForPause(probe)
        await search.settle()
        #expect(search.result?.isEmpty == true, "a change reported: the field searched again")
        await probe.release()
        await feed.settle()
    }

    @Test("A sync that fails is said, not counted as no change, and the next change syncs again (#348)")
    func aFailedSyncIsVisibleAndTheNextChangeSyncs() async throws {
        let failing = SyncFailure()
        let feed = SearchFeed(index: try SearchIndex(), sync: { machines, _ in try await failing.sync(machines) }, sleep: { _ in })
        feed.chatsChanged(machines: machines(1), browsed: [:])
        await feed.settle()
        #expect(feed.failure?.contains("disk is full") == true, "the failure is kept where the search view can show it")
        #expect(feed.changes == 0)
        feed.chatsChanged(machines: machines(2), browsed: [:])
        await feed.settle()
        #expect(await failing.calls == 2, "the next change synced again")
        #expect(feed.failure == nil, "a sync that worked clears the failure")
        #expect(feed.changes == 1)
    }

    @Test("When the chats change, the index takes them and a shown result is searched again")
    func chatsChange() async throws {
        let feed = SearchFeed(index: try SearchIndex(), sleep: { _ in })
        let search = feed.makeSearch()
        var machine = MachineState(endpoint: Fixtures.endpoint("Studio"))
        let chat = try Fixtures.session("working", overriding: ["id": "a", "title": "Webhook retry", "status": "idle"])
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: [chat]))
        feed.chatsChanged(machines: [machine], browsed: [:])
        await feed.settle()
        search.type("webhook")
        await search.settle()
        #expect(search.result.map(SearchSample.ids) == ["a"])
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: []))
        feed.chatsChanged(machines: [machine], browsed: [:])
        await feed.settle()
        await search.settle()
        #expect(search.result?.isEmpty == true, "the gone chat is gone from the shown result")
    }

    @Test("Following the demo: live and stopped hits across computers, and one computer's older chats without the window")
    func followingTheDemo() async throws {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20), olderChats: 12))
        defer { model.endDemo() }
        let feed = try SearchFeed.following(model)
        await model.start()
        feed.chatsChanged(machines: model.state.machines, browsed: model.browsed)
        await feed.settle()
        let studio = try #require(model.state.machines.first { $0.shownName == "Studio" })
        #expect(studio.cutSessions.count == 5, "13 stopped chats next to 2 live ones: 8 in the list, 5 in Older chats")
        let everything = feed.makeSearch()
        everything.type("tests")
        await everything.settle()
        #expect(everything.result?.sections.map(\.kind) == [.live, .stopped])
        let older = feed.makeSearch(scope: .olderChats(on: studio.id))
        for search in [everything, older] { search.type("widget") }
        await everything.settle()
        await older.settle()
        #expect(everything.result?.isEmpty == true, "stopped 32 days ago: outside the main list's window")
        let ids = Set(studio.cutSessions.map(\.id))
        #expect(older.result?.hits(among: ids).count == 1, "Older chats searches every chat of its computer")
    }
}

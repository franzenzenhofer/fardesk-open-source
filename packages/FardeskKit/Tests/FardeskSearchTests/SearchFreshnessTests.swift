import FardeskFixtures
import FardeskModels
import FardeskSearch
import FardeskStore
import Foundation
import Testing

/// A real index in memory whose sync or search fails while the test says so.
private actor Faults {
    struct Broken: Error {}

    private(set) var sync = false
    private(set) var search = false

    func set(sync: Bool) { self.sync = sync }
    func set(search: Bool) { self.search = search }
}

/// #538: a list claims "no match" or a count only for a search that ran on a current index.
@MainActor
struct SearchFreshnessTests {
    private func machines(_ titles: [String]) throws -> [MachineState] {
        var machine = MachineState(endpoint: Fixtures.endpoint("Studio"))
        let sessions = try titles.enumerated().map { index, title in
            try Fixtures.session("working", overriding: ["id": "chat-\(index)", "title": title])
        }
        machine.apply(.hello(machine: try Fixtures.machine(), sessions: sessions))
        return [machine]
    }

    private func feed(_ index: SearchIndex, _ faults: Faults) -> SearchFeed {
        SearchFeed(
            index: index,
            sync: { machines, browsed in
                if await faults.sync { throw Faults.Broken() }
                return try await index.sync(machines: machines, browsed: browsed)
            },
            sleep: { _ in })
    }

    @Test func aFailedIndexRefreshMakesTheShownResultStaleUntilOneWorks() async throws {
        let index = try SearchIndex()
        let faults = Faults()
        let feed = feed(index, faults)
        feed.chatsChanged(machines: try machines(["billing"]), browsed: [:])
        await feed.settle()
        let search = feed.makeSearch()
        search.type("invoice")
        await search.settle()
        #expect(search.isCurrent && search.outcome { $0.found } == .answered(0))

        await faults.set(sync: true)
        feed.chatsChanged(machines: try machines(["billing", "invoice"]), browsed: [:])
        await feed.settle()
        await search.settle()
        #expect(!search.isCurrent, "the new chat is not in the index: no \"no match\"")
        #expect(search.outcome { $0.found } == .unknown)
        let later = feed.makeSearch()
        later.type("invoice")
        await later.settle()
        #expect(!later.isCurrent, "a field made after the failure knows it too")

        await faults.set(sync: false)
        feed.chatsChanged(machines: try machines(["billing", "invoice"]), browsed: [:])
        await feed.settle()
        await search.settle()
        #expect(search.isCurrent && search.outcome { $0.found } == .answered(1))
    }

    @Test func aFailedSearchOfTheSameWordsIsNotCurrent() async throws {
        let index = try SearchIndex()
        let faults = Faults()
        let search = ChatSearch(
            search: { query, now in
                if await faults.search { throw Faults.Broken() }
                return try await index.search(query, now: now, scope: .everything)
            },
            sleep: { _ in })
        search.type("invoice")
        await search.settle()
        #expect(search.isCurrent)

        await faults.set(search: true)
        search.indexChanged()
        await search.settle()
        #expect(!search.isCurrent)
        #expect(search.outcome { $0.found } == .unknown)

        search.type("")
        #expect(search.failure == nil, "clearing the field removes the line about it")

        await faults.set(search: false)
        search.type("invoice")
        await search.settle()
        #expect(search.isCurrent)
    }
}

import FardeskSearch
import FardeskStore
import Foundation
import Testing

/// Counts the searches and holds the first one until the test lets it finish: a search that read the index before it
/// changed and delivers its result after.
private actor HeldFirstSearch {
    private(set) var runs = 0
    private var held: CheckedContinuation<Void, Never>?
    private var released = false

    func search(_ query: String) async -> SearchResult {
        runs += 1
        if runs == 1, !released { await withCheckedContinuation { held = $0 } }
        return SearchResult(query: query, hits: [])
    }

    func release() {
        released = true
        held?.resume()
        held = nil
    }

    var isHolding: Bool { held != nil }
}

/// SKM-25: an index change that lands while the first search of the words runs (no result shown yet) is not lost:
/// the words are searched again, so the field never keeps a result from the index before the change.
@MainActor
struct ChatSearchIndexChangeTests {
    @Test func anIndexChangeDuringTheFirstSearchSearchesAgain() async {
        let probe = HeldFirstSearch()
        let search = ChatSearch(search: { query, _ in await probe.search(query) }, now: { SearchSample.now })
        search.type("bill")
        while await !probe.isHolding { await Task.yield() }
        search.indexChanged()
        await probe.release()
        await search.settle()
        #expect(await probe.runs == 2, "the change during the running search ran the words again")
        #expect(search.result?.query == "bill" && search.isCurrent)
    }

    @Test func anIndexChangeWithNothingTypedSearchesNothing() async {
        let probe = HeldFirstSearch()
        let search = ChatSearch(search: { query, _ in await probe.search(query) }, now: { SearchSample.now })
        search.indexChanged()
        await search.settle()
        #expect(await probe.runs == 0)
    }
}

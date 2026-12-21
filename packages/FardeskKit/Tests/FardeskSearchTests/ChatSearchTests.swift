import FardeskSearch
import FardeskStore
import Foundation
import Testing

/// Records the searches that ran and holds the timer until the test lets it fire.
private actor Probe {
    private(set) var ran: [String] = []
    private(set) var cancelled: [String] = []
    private(set) var sleeps: [TimeInterval] = []
    private var waiting: [CheckedContinuation<Void, Never>] = []

    struct Unreadable: Error, CustomStringConvertible {
        var description: String { "index unreadable" }
    }

    private var broken = true

    func search(_ query: String) async throws -> SearchResult {
        ran.append(query)
        if query == "broken", broken { throw Unreadable() }
        if query == "slow" {
            do { try await Task.sleep(for: .seconds(30)) } catch {
                cancelled.append(query)
                throw error
            }
        }
        return SearchResult(query: query, hits: [])
    }

    func sleep(_ seconds: TimeInterval) async {
        sleeps.append(seconds)
        await withCheckedContinuation { waiting.append($0) }
    }

    func fire() {
        waiting.forEach { $0.resume() }
        waiting = []
    }

    /// The index opens again: the same words answer from now on (#534).
    func openIndex() { broken = false }

    var timers: Int { waiting.count }
}

@MainActor
@Suite("The search field: first key at once, then coalesced, a newer search cancels an older one")
struct ChatSearchTests {
    private func search(_ probe: Probe) -> ChatSearch {
        ChatSearch(
            search: { query, _ in try await probe.search(query) },
            sleep: { await probe.sleep($0) },
            now: { SearchSample.now }
        )
    }

    private func waitForTimer(_ probe: Probe) async {
        while await probe.timers == 0 { await Task.yield() }
    }

    @Test("The first key runs at once; later keys wait for the one timer and run the newest words once")
    func coalescing() async {
        let probe = Probe()
        let search = search(probe)
        search.type("b")
        await search.settle()
        #expect(search.result?.query == "b" && search.isCurrent)
        search.type("bi")
        search.type("bil")
        search.type("bill")
        #expect(!search.isCurrent, "the shown result is for older words: no \"no results\" yet")
        await waitForTimer(probe)
        await probe.fire()
        await search.settle()
        #expect(await probe.ran == ["b", "bill"])
        let sleeps = await probe.sleeps
        #expect(sleeps.count == 1 && abs(sleeps[0] - SearchSchedule.coalescing) < 0.001, "one timer of 0.1 s")
        #expect(search.result?.query == "bill" && search.isCurrent)
    }

    @Test("A newer search cancels the one still running")
    func cancel() async {
        let probe = Probe()
        let search = search(probe)
        search.type("slow")
        while await probe.ran.isEmpty { await Task.yield() }
        search.type("fast")
        await search.settle()
        #expect(search.result?.query == "fast")
        while await probe.cancelled.isEmpty { await Task.yield() }
        #expect(await probe.cancelled == ["slow"])
    }

    @Test("Clearing the field shows no result and stops the timer")
    func clear() async {
        let probe = Probe()
        let search = search(probe)
        search.type("b")
        await search.settle()
        search.type("bi")
        await waitForTimer(probe)
        search.type("")
        #expect(search.result == nil && search.query.isEmpty)
        await probe.fire()
        await search.settle()
        #expect(await probe.ran == ["b"], "the stopped timer runs nothing")
    }

    @Test("A search that fails is kept where the field can show it, and the next search that works clears it (#348)")
    func failure() async {
        let probe = Probe()
        let search = search(probe)
        search.type("broken")
        await search.settle()
        #expect(search.failure?.contains("index unreadable") == true)
        #expect(search.result == nil)
        search.type("")
        search.type("b")
        await search.settle()
        #expect(search.failure == nil && search.result?.query == "b")
    }

    @Test("Only a result that answers exactly the typed words counts as a found number (#544)")
    func outcomeOnlyForTheTypedWords() async {
        let probe = Probe()
        let search = search(probe)
        #expect(search.outcome { $0.found } == .unknown, "nothing typed and nothing answered: no count to state")
        search.type("b")
        #expect(search.outcome { $0.found } == .unknown, "the search has not answered the words yet")
        await search.settle()
        #expect(search.outcome { $0.found } == .answered(0), "a real zero is its own outcome")
        search.type("bi")
        #expect(search.outcome { $0.found } == .unknown, "the shown result answers older words")
        await waitForTimer(probe)
        await probe.fire()
        await search.settle()
        #expect(search.outcome { $0.found } == .answered(0))
    }

    @Test("A search that failed never states a found number (#544)")
    func outcomeAfterAFailureIsUnknown() async {
        let probe = Probe()
        let search = search(probe)
        search.type("broken")
        await search.settle()
        #expect(search.outcome { $0.found } == .unknown)
    }

    @Test("The count handed in is read from the answer for these words (one computer's shown hits, #544)")
    func outcomeUsesTheListsOwnCount() async {
        let probe = Probe()
        let search = search(probe)
        search.type("b")
        await search.settle()
        #expect(search.outcome { _ in 7 } == .answered(7))
    }

    @Test("Words typed while the index was not open search again once it opens, and the failure is gone (#534)")
    func indexRestoredSearchesAgain() async {
        let probe = Probe()
        let search = search(probe)
        search.type("broken")
        await search.settle()
        #expect(search.failure != nil)
        await probe.openIndex()
        search.indexRestored()
        await search.settle()
        #expect(search.failure == nil)
        #expect(search.result?.query == "broken")
    }
}

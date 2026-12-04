import FardeskSearch
import Foundation
import Testing

@Suite("The search budget: 2,000 chats, under 50 ms per key")
struct SearchBudgetTests {
    private static let chats = 2_000
    private static let budget: Duration = .milliseconds(50)

    @Test("Building the index for 2,000 chats, and changing one of them")
    func rebuild() async throws {
        let documents = SearchSample.many(Self.chats)
        let clock = ContinuousClock()
        var index: SearchIndex?
        let build = try await clock.measure { index = try await SearchSample.index(documents) }
        let built = try #require(index)
        #expect(await built.count == Self.chats)
        var changed = documents
        changed[7] = SearchSample.chat("chat7", title: "Renamed")
        let update = try await clock.measure { try await built.sync(changed) }
        print("SEARCH-BUDGET build of \(Self.chats) chats: \(build), one changed chat: \(update)")
        #expect(build < .seconds(1), "a rebuild at launch is cheap enough to keep the index in memory")
        #expect(update < Self.budget)
    }

    @Test("Every key of typical queries answers in under 50 ms")
    func perKey() async throws {
        let index = try await SearchSample.index(SearchSample.many(Self.chats))
        let clock = ContinuousClock()
        var slowest: Duration = .zero
        var hits = 0
        for query in ["billing webhook", "cafe parser", "studio fix", "the", "claude tests note"] {
            for end in query.indices {
                let typed = String(query[...end])
                var result: SearchResult?
                // The best of three runs per key: the budget is about the engine, and one run on a busy machine (other
                // test lanes run beside this one) measured the machine instead.
                var took: Duration = .seconds(60)
                for _ in 0..<3 {
                    took = min(took, try await clock.measure { result = try await index.search(typed, now: SearchSample.now) })
                }
                slowest = max(slowest, took)
                hits = max(hits, (result?.hits.count ?? 0) + (result?.more ?? 0))
            }
        }
        print("SEARCH-BUDGET slowest key over \(Self.chats) chats: \(slowest), most hits: \(hits)")
        #expect(hits > 1_000, "a broad word matches most chats, the worst case (shown and counted)")
        #expect(slowest < Self.budget)
    }
}

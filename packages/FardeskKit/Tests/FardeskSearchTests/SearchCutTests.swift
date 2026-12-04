@testable import FardeskSearch
import Foundation
import GRDB
import Testing

extension SearchIndex {
    /// The search as it was before results were cut: `highlight()` on every field of every matching row, the best field
    /// read from the marks, every hit ranked. Kept only here, as the measure for the cut search.
    func fullRanking(_ query: String, now: Date, scope: SearchScope) throws -> [SearchHit] {
        guard let pattern = FTS5Pattern(matchingAllPrefixesIn: query) else { return [] }
        let rows = try database.read { try Row.fetchAll($0, sql: Self.marksSQL, arguments: [pattern]) }
        return rows.compactMap { row -> SearchHit? in
            let id: Int64 = row[0]
            guard let document = documents[id], scope.contains(document, now: now) else { return nil }
            let marked = Self.marked(row)
            let field = marked.keys.min() ?? .title
            return SearchHit(chat: document.chat, field: field, marked: marked, state: document.state, time: document.time)
        }.sorted(by: SearchHit.ranked)
    }
}

@Suite("A result shows the best hits of each section and counts the rest")
struct SearchCutTests {
    private let now = SearchSample.now

    @Test(
        "The cut result is the start of the full ranking, marks included, in both scopes",
        arguments: ["the", "t", "billing webhook", "cafe", "studio fix", "claude tests note", "la", "number 1", "zzz"]
    )
    func sameAsFullRanking(query: String) async throws {
        let index = try await SearchSample.index(SearchSample.many(2_000))
        for scope in [SearchScope.everything, .olderChats(on: SearchSample.machine)] {
            let full = try await index.fullRanking(query, now: now, scope: scope)
            for limit in [5, SearchResult.shownPerSection] {
                let cut = try await index.search(query, now: now, scope: scope, limit: limit)
                for kind in SearchSectionKind.allCases {
                    let all = full.filter { $0.state.isLive == (kind == .live) }
                    let section = cut.sections.first { $0.kind == kind }
                    #expect(section?.hits ?? [] == Array(all.prefix(limit)), "\(query) \(kind) limit \(limit)")
                    #expect(section?.more ?? 0 == max(0, all.count - limit), "\(query) \(kind) limit \(limit)")
                }
                #expect(cut.hits.count + cut.more == full.count)
            }
        }
    }

    @Test("A broad word over 2,000 chats shows 50 per section and counts the rest")
    func broadWord() async throws {
        let index = try await SearchSample.index(SearchSample.many(2_000))
        let result = try await index.search("the", now: now)
        #expect(result.sections.map(\.hits.count) == [50, 50])
        #expect(result.more > 1_000)
        #expect(result.hits.allSatisfy { !$0.marked.isEmpty })
    }

    @Test("A result made of hits keeps the order, cuts each section and counts the rest")
    func resultOfHits() async throws {
        let chats = (0..<7).map { SearchSample.chat("c\($0)", title: "Parser", state: $0 < 4 ? .working : .stopped, hoursAgo: Double($0)) }
        let hits = try await SearchSample.index(chats).search("parser", now: now).hits
        let cut = SearchResult(query: "parser", hits: hits.reversed(), limit: 2)
        #expect(SearchSample.ids(cut) == ["c0", "c1", "c4", "c5"])
        #expect(cut.sections.map(\.more) == [2, 1] && cut.more == 3)
        #expect(cut.found == 7, "the net says how many matched in all, also the ones left out")
        #expect(SearchResult(query: "parser", hits: hits).more == 0)
    }

    @Test("The line under a cut list says how many more and what to do")
    func moreWords() {
        let english = Locale(identifier: "en_US")
        #expect(SearchWords.more(1_770, locale: english) == "and 1,770 more: type more to narrow")
        #expect(SearchWords.more(3, locale: english) == "and 3 more: type more to narrow")
        #expect(SearchWords.more(0) == nil)
    }
}

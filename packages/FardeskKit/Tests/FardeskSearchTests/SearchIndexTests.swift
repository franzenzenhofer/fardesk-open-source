import FardeskSearch
import Foundation
import Testing

@Suite("The search on the phone: precise match, rank, window, sections")
struct SearchIndexTests {
    private let now = SearchSample.now

    private func search(_ query: String, in documents: [SearchDocument]) async throws -> SearchResult {
        try await SearchSample.index(documents).search(query, now: now)
    }

    @Test("Case and accents are folded both ways")
    func folding() async throws {
        let chats = [SearchSample.chat("a", title: "Café Rechnung"), SearchSample.chat("b", title: "Uber die Brücke")]
        for query in ["cafe", "CAFÉ", "Cafe", "café"] {
            #expect(SearchSample.ids(try await search(query, in: chats)) == ["a"], "query \(query)")
        }
        #expect(SearchSample.ids(try await search("über brucke", in: chats)) == ["b"])
    }

    @Test("A word matches from the start of a word, never inside one")
    func wordStarts() async throws {
        let chats = [SearchSample.chat("a", title: "Invoices for March"), SearchSample.chat("b", title: "Voice notes")]
        #expect(SearchSample.ids(try await search("voice", in: chats)) == ["b"])
        #expect(SearchSample.ids(try await search("inv", in: chats)) == ["a"])
        #expect(SearchSample.ids(try await search("i", in: chats)) == ["a"])
        #expect(try await search("nvoice", in: chats).isEmpty)
    }

    @Test("Every word must be found, in any field")
    func everyWord() async throws {
        let chats = [
            SearchSample.chat("a", title: "Billing webhook", folder: "~/dev/api"),
            SearchSample.chat("b", title: "Billing page"),
        ]
        #expect(SearchSample.ids(try await search("billing webhook", in: chats)) == ["a"])
        #expect(SearchSample.ids(try await search("billing api", in: chats)) == ["a"], "one word in the title, one in the folder")
        #expect(try await search("billing nothing", in: chats).isEmpty)
        #expect(Set(SearchSample.ids(try await search("  billing  ", in: chats))) == ["a", "b"])
    }

    @Test("Nothing to look for finds nothing, also text that is only signs")
    func noWords() async throws {
        let chats = [SearchSample.chat("a", title: "Anything")]
        for query in ["", "   ", "*", "\"", "-:()"] {
            let result = try await search(query, in: chats)
            #expect(result.isEmpty && result.query == query, "query \(query)")
        }
        #expect(SearchSample.ids(try await search("any\"thing", in: chats)).isEmpty, "split into two words: any, thing")
        #expect(SearchSample.ids(try await search("(anything)", in: chats)) == ["a"], "signs are not syntax")
    }

    @Test("Rank by where it hit: name, title, folder, summary, computer; newest first inside a rank")
    func rank() async throws {
        let chats = [
            SearchSample.chat("computer", computer: "Parser box", hoursAgo: 0),
            SearchSample.chat("summary", summary: "Parser changed", hoursAgo: 0),
            SearchSample.chat("folder-old", folder: "~/dev/parser", hoursAgo: 5),
            SearchSample.chat("folder-new", folder: "~/dev/parser", hoursAgo: 1),
            SearchSample.chat("title", title: "The parser", hoursAgo: 9),
            SearchSample.chat("name", name: "Parser", hoursAgo: 20),
        ]
        let result = try await search("parser", in: chats)
        #expect(SearchSample.ids(result) == ["name", "title", "folder-new", "folder-old", "summary", "computer"])
        #expect(result.hits.map(\.field) == [.name, .title, .folder, .folder, .summary, .computer])
    }

    @Test("Inside a rank: needs you, then working, then your turn")
    func liveOrder() async throws {
        let chats = [
            SearchSample.chat("turn", title: "Upload", state: .yourTurn, hoursAgo: 0),
            SearchSample.chat("working", title: "Upload", state: .working, hoursAgo: 1),
            SearchSample.chat("asks", title: "Upload", state: .needsYou, hoursAgo: 2),
        ]
        #expect(SearchSample.ids(try await search("upload", in: chats)) == ["asks", "working", "turn"])
    }

    @Test("Sections Live and Stopped, in that order; a stopped chat only while it ended within 30 days")
    func sectionsAndWindow() async throws {
        let chats = [
            SearchSample.chat("stopped-recent", title: "Login", state: .stopped, hoursAgo: 29 * 24),
            SearchSample.chat("stopped-old", title: "Login", state: .stopped, hoursAgo: 31 * 24),
            SearchSample.chat("live-old", title: "Login", state: .working, hoursAgo: 90 * 24),
            SearchSample.chat("live", name: "Login", state: .yourTurn),
        ]
        let result = try await search("login", in: chats)
        #expect(result.sections.map(\.kind) == [.live, .stopped])
        #expect(result.sections[0].hits.map(\.chat.sessionID) == ["live", "live-old"])
        #expect(result.sections[1].hits.map(\.chat.sessionID) == ["stopped-recent"])
        #expect(result.sections.map(\.id) == [.live, .stopped])
        let onlyStopped = try await search("login", in: [chats[0]])
        #expect(onlyStopped.sections.map(\.kind) == [.stopped], "an empty section is left out")
    }

    @Test("Each hit marks the found words in every field that hit")
    func marks() async throws {
        let chats = [SearchSample.chat("a", name: "Café billing", title: "Billing and more billing", summary: "No hit")]
        let hit = try #require(try await search("bill caf", in: chats).hits.first)
        #expect(hit.field == .name)
        #expect(hit.marked[.name]?.text == "Café billing")
        #expect(hit.marked[.name]?.markedWords == ["Café", "billing"])
        #expect(hit.marked[.title]?.markedWords == ["Billing", "billing"])
        #expect(hit.marked[.summary] == nil)
        #expect(hit.id == hit.chat)
    }

    @Test("The marker characters in a chat's own text never become marks")
    func markerCharactersInText() async throws {
        let chats = [SearchSample.chat("a", title: "odd \u{1}text\u{2} here")]
        let hit = try #require(try await search("here", in: chats).hits.first)
        #expect(hit.marked[.title]?.text == "odd text here")
        #expect(hit.marked[.title]?.markedWords == ["here"])
    }

    @Test("Sync writes new and changed chats, removes gone ones and leaves the rest")
    func sync() async throws {
        let index = try SearchIndex()
        let first = [SearchSample.chat("a", title: "Alpha"), SearchSample.chat("b", title: "Beta")]
        #expect(try await index.sync(first) == 2)
        #expect(try await index.sync(first) == 0, "nothing changed, nothing written")
        let renamed = [SearchSample.chat("a", title: "Gamma"), SearchSample.chat("c", title: "Delta")]
        #expect(try await index.sync(renamed) == 3, "a changed, b gone, c new")
        #expect(await index.count == 2)
        #expect(try await index.search("alpha", now: now).isEmpty)
        #expect(try await index.search("beta", now: now).isEmpty)
        #expect(SearchSample.ids(try await index.search("gamma", now: now)) == ["a"])
        #expect(try await index.sync([]) == 2)
        #expect(try await index.search("delta", now: now).isEmpty, "logout and forgetting leave nothing behind")
    }

    @Test("A cancelled search throws instead of answering")
    func cancelled() async throws {
        let index = try await SearchSample.index([SearchSample.chat("a", title: "Alpha")])
        let task = Task {
            withUnsafeCurrentTask { $0?.cancel() }
            return try await index.search("alpha", now: SearchSample.now)
        }
        await #expect(throws: CancellationError.self) { try await task.value }
    }
}

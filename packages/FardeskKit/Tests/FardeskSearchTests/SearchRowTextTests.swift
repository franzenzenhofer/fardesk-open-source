import FardeskFixtures
import FardeskModels
import FardeskSearch
import FardeskStore
import Foundation
import Testing

@Suite("A result row: the found words marked where the row shows them, and the line that says where the chat is")
struct SearchRowTextTests {
    private let now = SearchSample.now

    private func hit(_ query: String, _ document: SearchDocument, scope: SearchScope = .everything) async throws -> SearchHit {
        try #require(try await SearchSample.index([document]).search(query, now: now, scope: scope).hits.first)
    }

    private func session(title: String, name: String? = nil, cwd: String = "/Users/dev/code/api") throws -> SessionSummary {
        let label: [String: any Sendable] = ["name": name ?? NSNull(), "color": NSNull(), "pinned": false]
        return try Fixtures.session("idleResume", overriding: ["title": title, "cwd": cwd, "label": label])
    }

    private func bold(_ text: AttributedString) -> [String] {
        text.runs.filter { $0.inlinePresentationIntent == .stronglyEmphasized }.map { String(text[$0.range].characters) }
    }

    @Test("A title hit is marked in the title; the context names the computer and the folder")
    func titleHit() async throws {
        let found = try await hit("bill", SearchSample.chat("a", title: "Billing webhook", folder: "~/code/api"))
        let row = SearchRowText(hit: found, session: try session(title: "Billing webhook"), computer: "Studio")
        #expect(row.title?.markedWords == ["Billing"])
        #expect(bold(try #require(row.title).attributed) == ["Billing"])
        #expect(String(row.contextLine.characters) == "Studio\(TextSeparator.dot)~/code/api")
        #expect(bold(row.contextLine).isEmpty)
    }

    @Test("A name hides the title: a hit in the hidden title shows in the context, a summary hit too, and marked")
    func hiddenTitleAndSummary() async throws {
        let document = SearchSample.chat("a", name: "Money", title: "Billing webhook", folder: "~/code/api", summary: "Billing works")
        let found = try await hit("billing", document)
        let row = SearchRowText(hit: found, session: try session(title: "Billing webhook", name: "Money"), computer: nil)
        #expect(row.title == nil, "the shown name holds no found word")
        #expect(row.context.map(\.text) == ["~/code/api", "Billing webhook", "Billing works"])
        #expect(bold(row.contextLine) == ["Billing", "Billing"])
    }

    @Test("A hit in the computer's name is marked in the context")
    func computerHit() async throws {
        let found = try await hit("studio", SearchSample.chat("a", title: "Anything", folder: "~/x", computer: "Studio"))
        let row = SearchRowText(hit: found, session: try session(title: "Anything", cwd: "/Users/dev/x"), computer: "Studio")
        #expect(bold(row.contextLine) == ["Studio"])
        #expect(MarkedText(plain: "plain").marks.isEmpty)
    }

    @Test("One computer's scope: other computers' chats are left out, stopped chats of any age are in")
    func scope() async throws {
        let other = UUID()
        let old = SearchSample.chat("old", title: "Parser", state: .stopped, hoursAgo: 24 * 90)
        let elsewhere = SearchDocument(chat: SessionRef(machineID: other, sessionID: "b"), fields: [.title: "Parser"], state: .yourTurn, time: now)
        let index = try await SearchSample.index([old, elsewhere])
        #expect(SearchSample.ids(try await index.search("parser", now: now)) == ["b"], "the main list: 90 days is too old")
        let scoped = try await index.search("parser", now: now, scope: .olderChats(on: SearchSample.machine))
        #expect(SearchSample.ids(scoped) == ["old"])
        #expect(scoped.hits(among: ["other"]).isEmpty && scoped.hits(among: ["old"]).count == 1)
    }

    @Test("No match says what was searched and where")
    func noMatchWords() {
        let main = SearchWords.noMatch(" zebra ", scope: .everything)
        #expect(main.contains("\"zebra\"") && main.contains("on this phone") && main.contains("30 days"))
        let older = SearchWords.noMatch("zebra", scope: .olderChats(on: UUID()), computer: "Studio")
        #expect(older.contains("\"zebra\"") && older.contains("older chats of Studio"))
        #expect(SearchWords.noMatch("x", scope: .olderChats(on: UUID())).contains("this computer"))
        #expect(SearchSectionKind.allCases.map(\.title) == ["Live", "Stopped"])
    }
}

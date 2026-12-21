@testable import FardeskStore
import Foundation
import Testing

/// The text of a reply with a quote (#448): the block the session gets, and the split the own bubble draws from it.
struct QuotedReplyTests {
    @Test func theQuoteIsABlockThenAnEmptyLineThenTheAnswer() {
        #expect(QuotedReply.compose(quote: "one\ntwo", answer: "yes") == "> one\n> two\n\nyes")
        #expect(QuotedReply.compose(quote: "a\n\nb", answer: "ok") == "> a\n>\n> b\n\nok")
        #expect(QuotedReply.compose(quote: "  x \n", answer: "") == "> x", "no answer: only the block")
        #expect(QuotedReply.compose(quote: " \n ", answer: "plain") == "plain", "white space is no quote")
    }

    @Test func parseTakesTheBlockOffAgain() {
        #expect(QuotedReply.parse("> one\n> two\n\nyes") == .init(quote: "one\ntwo", answer: "yes"))
        #expect(QuotedReply.parse(">tight\n\nyes") == .init(quote: "tight", answer: "yes"))
        #expect(QuotedReply.parse("> only") == .init(quote: "only", answer: ""))
        #expect(QuotedReply.parse("> q\n\nline 1\nline 2\n\nline 4") == .init(quote: "q", answer: "line 1\nline 2\n\nline 4"))
        #expect(QuotedReply.parse("no quote\n> later") == nil)
        #expect(QuotedReply.parse("") == nil)
    }

    @Test(arguments: [
        ("one", "answer"), ("a\n\nb\n> c", "x\n\ny"), ("> already quoted", "> an answer that starts like a quote"),
        ("multi\nline\nquote", ""), ("with *marks* and `code`", "ok"),
    ])
    func composeAndParseAreInverse(quote: String, answer: String) {
        let text = QuotedReply.compose(quote: quote, answer: answer)
        #expect(QuotedReply.parse(text) == .init(quote: quote, answer: answer))
    }

    @Test func theOriginalIsTheLastRowBeforeWithThoseWords() {
        let rows = [
            (id: "a", text: "Cost is 5 EUR"), (id: "b", text: "ok"), (id: "c", text: "Cost is 5 EUR"),
            (id: "d", text: QuotedReply.compose(quote: "Cost is 5 EUR", answer: "fine")), (id: "e", text: "later"),
        ]
        #expect(QuotedReply.originalID(of: "Cost is 5 EUR", before: "d", in: rows) == "c")
        #expect(QuotedReply.originalID(of: " Cost is 5 EUR\n", before: "c", in: rows) == "a")
        #expect(QuotedReply.originalID(of: "fine", before: "e", in: rows) == "d", "a reply counts by its answer")
        #expect(QuotedReply.originalID(of: "Cost is 5 EUR", before: "a", in: rows) == nil)
        #expect(QuotedReply.originalID(of: "never said", before: "e", in: rows) == nil)
        #expect(QuotedReply.originalID(of: "", before: "e", in: rows) == nil)
        #expect(QuotedReply.originalID(of: "ok", before: "missing", in: rows) == nil)
    }

    @MainActor @Test func theDraftStoreAsksTheComposerForTheFocus() async {
        let store = await DraftStoreTests.store(nil)
        let key = DraftKey.chat(machineID: UUID(), sessionID: "s1")
        let before = store.fillCount(key)
        store.requestFocus(for: key)
        #expect(store.fillCount(key) == before + 1)
        #expect(store.takeFocusRequest(key))
        #expect(!store.takeFocusRequest(key), "once")
    }
}

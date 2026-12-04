import FardeskFixtures
import FardeskModels
import Foundation
@testable import FardeskStore
import Testing

@Suite("Chat transcript text (copy and select)")
struct ChatTranscriptTextTests {
    private func steps() throws -> FeedBlock {
        guard case .files(let files) = try Fixtures.activity("files") else { throw FixtureShapeError() }
        return .steps(id: "s1", steps: FeedSteps(count: 1, latest: FeedToolRow(files: files)))
    }

    @Test func copiesTheWordsOfAMessageAndNothingForRowsThatAreNoMessage() throws {
        #expect(ChatTranscriptText.message(.user(id: "u", text: "Hello", files: [], sentAt: .distantPast)) == "Hello")
        #expect(ChatTranscriptText.message(.user(id: "u", text: "", files: [AttachedFile(kind: .image, path: "/a/b.png")], sentAt: .distantPast)) == nil)
        #expect(ChatTranscriptText.message(.assistant(id: "a", text: "Hi **there**")) == "Hi **there**")
        #expect(ChatTranscriptText.message(try steps()) == nil)
        #expect(ChatTranscriptText.message(.note(id: "n", symbolName: nil, text: "Note")) == nil)
    }

    @Test func theWholeChatKeepsOrderPrefixesAndOneLineForWork() throws {
        let blocks: [FeedBlock] = [
            .user(id: "u1", text: "Fix the bug", files: [], sentAt: .distantPast),
            try steps(),
            .assistant(id: "a1", text: "Done.\n\nIt works."),
            .note(id: "n1", symbolName: "checkmark", text: "Allowed: Bash"),
        ]
        #expect(ChatTranscriptText.chat(blocks) == "You: Fix the bug\n\nEdited PaintEngine.swift\n\nClaude: Done.\n\nIt works.\n\nAllowed: Bash")
    }

    @Test func attachmentsAreNamedAndImageMarkupNeverAppears() {
        let parts = AttachedFiles(parsing: "Look at this\nAttached image: /tmp/20261124T100000123Z-shot.png\n[image]")
        let block = FeedBlock.user(id: "u", text: parts.words, files: parts.files, sentAt: .distantPast)
        let text = ChatTranscriptText.chat([block])
        #expect(text == "You: Look at this\nAttached: shot.png")
        #expect(!text.contains("[image]"))
        let onlyFile = FeedBlock.user(id: "u", text: "", files: [AttachedFile(kind: .audio, path: "/x/voice.m4a")], sentAt: .distantPast)
        #expect(ChatTranscriptText.chat([onlyFile]) == "Attached: voice.m4a")
    }

    @Test func anEmptyChatIsEmptyText() {
        #expect(ChatTranscriptText.chat([]).isEmpty)
    }
}

import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// A chat the owner just made takes its first message in the reply field, whatever agent it is for. Before the machine
/// lists the chat, the app shows its own summary of it; for an agent other than the default one that summary once
/// named nothing the chat can do, so the chat showed "chats are read only here" and could never get its first message
/// (found on the simulator, 2026-12-01).
struct NewChatComposerTests {
    private static func newChat(agent: String?) -> SessionSummary {
        let request = NewSessionRequest(cwd: "/Users/dev/smear-studio", prompt: nil, worktree: false, model: nil, agent: agent)
        return SessionSummary.newChat(id: "fresh", request: request, at: Date())
    }

    @Test("A new chat has the reply field", arguments: [nil, "claude", "codex", "pi", "an-agent-of-tomorrow"] as [String?])
    func aNewChatHasTheReplyField(agent: String?) {
        let chat = Self.newChat(agent: agent)
        #expect(ComposerMode(session: chat) == .composer)
        #expect(chat.isWritable)
    }

    @Test func aNewChatOfAnotherAgentSaysWhatItCanDo() {
        #expect(Self.newChat(agent: "pi").sessionCapabilities == [.list, .read, .live, .name, .message])
        // The default agent keeps the rules of its reply mode: no list of its own.
        #expect(Self.newChat(agent: nil).capabilities == nil)
    }
}

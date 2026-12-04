import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Testing

/// #152: what a coding agent other than Claude Code asks through the daemon's request gate (the recorded Codex
/// app-server exchanges, `permissionCodexCommand`, `permissionCodexFileChange`, `questionCodex`) is an ordinary permission
/// or question. The app needs nothing new: the cards show the whole command with its reason, the file with its diff,
/// the question with its options.
struct AgentRequestContractTests {
    private func card(_ name: String) throws -> PermissionPresentation {
        PermissionPresentation(permission: try Fixtures.decode(PermissionActivity.self, "Activity", name))
    }

    @Test func aCommandShowsTheWholeLineAndTheReason() throws {
        let p = try card("permissionCodexCommand")
        #expect(p.cardTitle == "Allow command?")
        #expect(p.summary == "/bin/zsh -lc 'touch probe-escalated.txt'\n\nMay I run touch outside the read-only sandbox to create the requested empty file?")
        #expect(p.cwdLabel == "~/work/demo")
        #expect(!p.requiresConfirmation)
    }

    @Test func aFileChangeShowsTheFileAndItsDiff() throws {
        let p = try card("permissionCodexFileChange")
        #expect(p.cardTitle == "Allow edit?")
        #expect(p.summary == "Add notes.txt (+1)\n\nhello probe")
    }

    @Test func aQuestionIsAQuestionCardWithItsOptions() throws {
        guard case .question(let question) = try Fixtures.activity("questionCodex") else {
            Issue.record("questionCodex must decode as a question")
            return
        }
        #expect(question.state == .pending)
        #expect(question.options == ["Red", "Blue"])
        #expect(question.questions?.first?.header == "Colour")
        #expect(question.questions?.first?.optionDetails?.map(\.description) == ["Use red for the probe.", "Use blue for the probe."])
    }
}

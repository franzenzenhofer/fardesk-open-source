import FardeskModels
import Foundation
import Testing

/// Feature "message-outcome" (#239): the daemon's cold question lists the app's messages it holds back; an older daemon
/// and Claude Code's own dialogs list none.
struct HeldOutcomeContractTests {
    private func dialog(_ name: String) throws -> DialogActivity {
        let data = try Data(contentsOf: FixtureCatalog.fixturesDirectory.appending(path: "Activity/\(name).json"))
        guard case .dialog(let dialog) = try FardeskJSON.makeDecoder().decode(Activity.self, from: data) else {
            throw HeldOutcomeTestError.notADialog
        }
        return dialog
    }

    private enum HeldOutcomeTestError: Error { case notADialog }

    @Test func aHeldQuestionListsItsMessagesInOrder() throws {
        let messages = try #require(try dialog("dialogColdResumeHoldsMessages").messages)
        #expect(messages.map(\.state) == [.held, .held])
        #expect(messages.map(\.clientMessageId) == ["5b0c8e1a-7d2f-4a63-9e14-3c8f6a2d9b70", "9e2d4c1b-3a5f-4e87-b6d0-1f7c8a9e2b34"])
        #expect(messages.allSatisfy { $0.reason == nil })
        #expect(messages.map(\.text) == ["Run the tests again and fix what fails.", "Then write a short summary."])
    }

    @Test func aHeldMessageWithoutWordsFromAnOlderDaemonStillDecodes() throws {
        let outcome = try JSONDecoder().decode(HeldOutcome.self, from: Data(#"{"clientMessageId":"c1","state":"held"}"#.utf8))
        #expect(outcome.text == nil && outcome.state == .held)
    }

    @Test func aMessageNotSentCarriesItsReason() throws {
        let message = try #require(try dialog("dialogColdResumeNotSent").messages?.first)
        #expect(message.state == .notSent)
        #expect(message.reason?.hasPrefix("You chose not to send it") == true)
    }

    @Test func aMessageThatWentOutNamesTheChatItWentTo() throws {
        let message = try #require(try dialog("dialogColdResumeSentToNewChat").messages?.first)
        #expect(message.state == .sent && message.sessionId == "7c3e9a14-2b6d-4f80-a1c5-9d2e4b7f6a03" && message.reason == nil)
        #expect(try dialog("dialogColdResumeHoldsMessages").messages?.allSatisfy { $0.sessionId == nil } == true)
    }

    @Test func anOlderDaemonsQuestionAndClaudeCodesOwnDialogListNone() throws {
        #expect(try dialog("dialogColdResumeAskedByFardesk").messages == nil)
        #expect(try dialog("dialogColdResumePending").messages == nil)
    }

    @Test func anUnknownStateStaysUnknownAndABrokenListIsIgnored() throws {
        let outcome = try JSONDecoder().decode(HeldOutcome.self, from: Data(#"{"clientMessageId":"c1","state":"later"}"#.utf8))
        #expect(outcome.state == .unknown)
        let json = #"{"kind":"dialog","id":"d1","ts":"2027-01-15T08:00:00.000Z","requestId":"r1","dialogKind":"k","choices":[],"payload":{},"messages":[{"state":"held"}]}"#
        guard case .dialog(let broken) = try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8)) else {
            throw HeldOutcomeTestError.notADialog
        }
        #expect(broken.messages == nil, "a list this build cannot read never fails the row")
    }
}

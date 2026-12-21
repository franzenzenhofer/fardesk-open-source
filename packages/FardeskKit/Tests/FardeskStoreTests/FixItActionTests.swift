import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #442, #443: Fix it acts first (take over, resume, send again), says the owner is away, and is on every stuck card and
/// every failure surface. The owner's words (2026-12-15): "if it's from the mobile, then actually the user is not in
/// front of the desktop."
struct FixItActionTests {
    private func facts(_ change: (inout FixItFacts) -> Void) -> FixItFacts {
        var facts = FixItFacts()
        change(&facts)
        return facts
    }

    // MARK: The decision (row 20.1)

    @Test func aChatStuckInItsTerminalIsTakenOverAndAsksAgainWhenARequestWaited() {
        let waiting = facts { $0.canTakeover = true; $0.waitsAtComputer = true; $0.requestWaiting = true }
        #expect(FixItAction.decide(waiting) == .takeOver(askAgain: true, resend: false))
        let cannotType = facts { $0.canTakeover = true; $0.requestCannotBeTyped = true; $0.requestWaiting = true; $0.notSent = 2 }
        #expect(FixItAction.decide(cannotType) == .takeOver(askAgain: true, resend: true))
    }

    @Test func aFailureThatSaysTakeOverInsteadTakesTheChatOver() {
        for reason in [
            "session is running in a terminal: take over instead",
            "conflict: the plan dialog of this request is not on the screen",
            "request r1 of session s no longer waits at the computer, so nothing was typed",
            "the dialog is taller than the terminal: tap Fix it to take the chat over and have it asked again here",
            "this question cannot be typed into: tap Fix it", "the dialog cannot be read", "the chat has 2 open requests",
            "the request is still open", "it cannot be answered from the phone",
        ] {
            #expect(FixItAction.saysTerminal(reason), "\(reason)")
            let stuck = facts { $0.canTakeover = true; $0.canMessage = true; $0.reasons = [reason] }
            #expect(FixItAction.decide(stuck) == .takeOver(askAgain: false, resend: false), "\(reason)")
        }
        let other = facts { $0.canTakeover = true; $0.canMessage = true; $0.reasons = ["timeout"] }
        #expect(FixItAction.decide(other) == .takeOver(askAgain: false, resend: false), "a terminal chat is taken over whatever the text says")
        #expect(FixItAction.decide(facts { $0.canMessage = true; $0.reasons = ["timeout"] }) == .helper)
    }

    @Test func aTerminalChatThatOnlySeemsSlowIsNotTakenOver() {
        // Nothing failed, nothing waits, nothing is Not sent: a take over would end its running tool call.
        #expect(FixItAction.decide(facts { $0.canTakeover = true; $0.canMessage = true }) == .helper)
    }

    @Test func aMessageThatCannotBeSentToATerminalChatTakesItOverAndSendsItAgain() {
        let stuck = facts { $0.canTakeover = true; $0.notSent = 1 }
        #expect(FixItAction.decide(stuck) == .takeOver(askAgain: false, resend: true))
    }

    @Test func anEndedChatIsResumedAndItsNotSentMessagesGoAgain() {
        #expect(FixItAction.decide(facts { $0.canResume = true }) == .resume(resend: false))
        #expect(FixItAction.decide(facts { $0.canResume = true; $0.notSent = 3 }) == .resume(resend: true))
    }

    @Test func aNotSentMessageOfALiveChatIsSentAgain() {
        #expect(FixItAction.decide(facts { $0.canMessage = true; $0.notSent = 1 }) == .resend)
    }

    @Test func everythingElseGoesToAHelper() {
        #expect(FixItAction.decide(facts { $0.canMessage = true }) == .helper)
        #expect(FixItAction.decide(facts { $0.canMessage = true; $0.requestWaiting = true }) == .helper)
        #expect(FixItAction.decide(FixItFacts()) == .helper)
        let offline = facts { $0.machineOnline = false; $0.canTakeover = true; $0.waitsAtComputer = true; $0.canResume = true }
        #expect(FixItAction.decide(offline) == .helper, "an offline computer takes nothing over")
    }

    @Test func theOrderIsTakeOverThenResumeThenResend() {
        let all = facts { $0.canTakeover = true; $0.canResume = true; $0.canMessage = true; $0.waitsAtComputer = true; $0.notSent = 1 }
        #expect(FixItAction.decide(all) == .takeOver(askAgain: false, resend: true))
        let ended = facts { $0.canResume = true; $0.canMessage = true; $0.notSent = 1 }
        #expect(FixItAction.decide(ended) == .resume(resend: true))
    }

    @Test func theAskAgainMessageNamesTheTakeOverAndDoesNotSendTheOwnerToTheComputer() {
        #expect(FixItWords.askAgain.contains("took this chat over") && FixItWords.askAgain.contains("Ask it again"))
        #expect(!FixItWords.askAgain.lowercased().contains("at the computer"))
    }

    // MARK: The words (row 20.2)

    private func prompt(_ context: FixItContext) throws -> String {
        FixItPlan.prompt(for: try Fixtures.session("waitingTerminal"), context: context)
    }

    @Test func theFixItPromptSaysTheOwnerIsAwayAndToDoItYourself() throws {
        for remote in [false, true] {
            let text = try prompt(FixItContext(machineName: "Studio", remote: remote))
            #expect(text.contains("The owner is NOT at the computer and knows no details"))
            #expect(text.contains("Do the fix yourself"))
            #expect(text.contains("Never answer with a step the owner would do at the computer"))
            #expect(text.contains("what was wrong and what you did"))
            #expect(!text.contains("what the user still has to do"))
        }
    }

    @Test func theFixItPromptHandsOnTheWholeContext() throws {
        let session = try Fixtures.session("waitingTerminal")
        let failure = FailureContext(
            failureId: "f-0b7d2e94c1a85f36", machineID: UUID(), machineName: "Studio", action: "answer the question",
            reason: "session is running in a terminal: take over instead", surface: .notice, chatID: session.id)
        let recent = ["owner: Which tea?", "Claude: Green or black?"]
        let text = FixItPlan.prompt(for: session, context: FixItContext(
            machineName: "Studio", remote: false, request: "a question: Tea?", failure: failure, recentLines: recent))
        for part in [
            session.displayTitle, session.id, session.cwd, "The request the app shows: a question: Tea?",
            "could not answer the question", "take over instead", "f-0b7d2e94c1a85f36", "> owner: Which tea?", "> Claude: Green or black?",
        ] {
            #expect(text.contains(part), "missing: \(part)")
        }
    }

    @Test func theLastLinesAreTheNewestSaidRowsCutAndOnOneLine() throws {
        let rows = try ["user", "assistant"].map { try Fixtures.activity($0) }
        let lines = FixItPlan.recentLines(rows + rows + rows + rows)
        #expect(lines.count == FixItPlan.recentCount)
        #expect(lines.allSatisfy { !$0.contains("\n") && $0.count <= FixItPlan.recentLength + 20 })
        #expect(FixItPlan.recentLines([]) == [])
    }

    @Test func aFailureWithoutAChatGetsThePromptWithTheAwayRule() {
        let failure = FailureContext(
            failureId: nil, machineID: UUID(), machineName: "Studio", action: "start the chat", reason: "Pi ended while starting", surface: .alert, chatID: nil)
        let text = FixItPlan.failurePrompt(failure)
        #expect(text.contains(FixItPlan.awayRule(.away)) && text.contains("Pi ended while starting") && text.contains("start the chat"))
    }

    @Test func theReportTextCarriesTheAwayRuleForTheCoordinatorAndAHelper() {
        let failure = FailureContext(
            failureId: "f-0b7d2e94c1a85f36", machineID: UUID(), machineName: "Studio", action: "create the chat", reason: "x", surface: .newChat, chatID: nil)
        let app = TelemetryIdentity(appVersion: "4.0.0", build: "1", platform: "iOS 26.1")
        for forCoordinator in [true, false] {
            let text = FailureReportText.text(failure, forCoordinator: forCoordinator, app: app, tappedAt: Date())
            #expect(text.contains(FixItPlan.awayRule(.away)), "forCoordinator \(forCoordinator)")
            #expect(!text.contains("what would fix it"))
        }
    }
}

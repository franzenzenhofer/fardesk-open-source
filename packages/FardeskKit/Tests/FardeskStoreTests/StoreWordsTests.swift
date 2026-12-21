import FardeskFixtures
import FardeskStore
import Foundation
import Testing

/// #382: the words of the store come from one place each.
struct StoreWordsTests {
    @Test func pluralSaysOneAndManyAndNone() {
        #expect([0, 1, 2].map { Plural.count($0, "job") } == ["0 jobs", "1 job", "2 jobs"])
        #expect([1, 3].map { Plural.noun($0, "copy", "copies") } == ["copy", "copies"])
        #expect(SessionPresentation.jobsRunning(1).hasSuffix("1 job running") && SessionPresentation.jobsRunning(2).hasSuffix("2 jobs running"))
    }

    /// #530: the confirmation names the answer that is really pending, so a tap that says "Allow" never sends
    /// "Always allow".
    @Test func theConfirmationNamesTheAnswerThatWaits() {
        let once = CardWords.confirmation(for: .allow)
        #expect(once.title == CardWords.looksDestructive)
        #expect(once.buttonTitle == CardWords.allow)
        #expect(once.message == "Allows this request once.")
        let always = CardWords.confirmation(for: .allowAlways)
        #expect(always.title == CardWords.looksDestructive)
        #expect(always.buttonTitle == CardWords.alwaysAllow)
        #expect(always.message == "Allows this request every time, without asking.")
        #expect(always.message != once.message, "each answer has its own short explanation")
    }

    /// A plan approval that needs the confirmation names its own choice, not "Allow".
    @Test func aPlanApprovalsConfirmationNamesThatChoice() {
        let shown = CardWords.confirmation(for: .approveBypass)
        #expect(shown.buttonTitle == PlanPresentation.Choice.approveBypass.title)
        #expect(shown.message == CardWords.confirmChoice)
    }

    @Test func aWaitAtTheComputerUsesTheCardWordsAndTheDetailDropsThem() throws {
        let session = try Fixtures.session("waitingPermission", overriding: [
            "waitingFor": "terminal", "summary": "\(CardWords.needsYouAtComputer): trust prompt",
        ])
        let shown = SessionPresentation(session: session, now: Date())
        #expect(shown.statusLabel == CardWords.needsYouAtComputer)
        #expect(shown.subtitleParts == [CardWords.needsYouAtComputer, "trust prompt"])
    }
}

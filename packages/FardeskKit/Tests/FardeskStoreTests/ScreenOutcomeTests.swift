import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #535: An outcome of a screen dialog keypress stays attached to the (session, dialog) that produced it. It is never
/// shown on a later dialog's card, cleared on replacement or disappearance, and a late completion for a retired dialog
/// is ignored.
struct ScreenOutcomeTests {
    private func outcome(dialogID: String = "d1", sessionID: String = "s1", text: String = "Typed at the computer.") -> ScreenOutcome {
        ScreenOutcome(sessionID: sessionID, dialogID: dialogID, text: text)
    }

    // MARK: The outcome for the (session, dialog) that produced it is shown

    @Test func shownForTheDialogThatProducedIt() {
        let outcome = outcome()
        #expect(outcome.textShown(for: "d1", sessionID: "s1") == "Typed at the computer.")
    }

    // MARK: Replacement: a different dialog never shows the previous outcome

    @Test func notShownForAReplacementDialog() {
        let outcome = outcome(dialogID: "d1")
        #expect(outcome.textShown(for: "d2", sessionID: "s1") == nil)
    }

    // MARK: Disappearance: no dialog means no outcome

    @Test func notShownWhenNoDialogIsPresent() {
        let outcome = outcome()
        #expect(outcome.textShown(for: nil, sessionID: "s1") == nil)
    }

    // MARK: Late completion: an answer for a retired dialog is ignored

    @Test func lateCompletionForARetiredDialogIsIgnored() {
        // The keypress targeted "d-old"; by the time it completed, the screen already shows "d-now".
        let outcome = outcome(dialogID: "d-old")
        #expect(outcome.textShown(for: "d-now", sessionID: "s1") == nil)
    }

    // MARK: Session boundary

    @Test func notShownInADifferentSession() {
        let outcome = outcome(sessionID: "s1")
        #expect(outcome.textShown(for: "d1", sessionID: "s2") == nil)
    }

    // MARK: A refusal on an unchanged dialog stays visible

    @Test func refusalOnTheSameDialogStaysVisible() {
        let refusal = "does not show the dialog the phone showed"
        let outcome = outcome(text: refusal)
        #expect(outcome.textShown(for: "d1", sessionID: "s1") == refusal)
    }

    // MARK: The id is the one the view reads from a real screen result

    @Test func matchesTheDialogIDOfAReadScreenResult() throws {
        let read: ScreenDialogResult = try Fixtures.decode(ScreenDialogResult.self, "ScreenDialogResult", "choices")
        let dialog = try #require(read.dialog)
        let outcome = ScreenOutcome(sessionID: "s1", dialogID: dialog.id, text: "Typed at the computer.")
        #expect(outcome.textShown(for: read.dialog?.id, sessionID: "s1") == "Typed at the computer.")
    }
}
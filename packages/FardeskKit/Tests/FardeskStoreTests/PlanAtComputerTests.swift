import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// #204 (round 15 row 5.4): a plan that waits at the computer shows the plan card: the whole plan always, its fixed
/// buttons when the daemon can type them (feature `plan-at-terminal`), else the plan with Take over, or Fix it with the
/// reason. Never "Or answer at the computer." with Fix it alone.
struct PlanAtComputerTests {
    private static let plan = "# Brew tea\n\n1. Boil water.\n2. Steep for three minutes."

    private func activity(typable: String, planChoices: String? = #"["approve_auto","approve_manual","revise"]"#, plan: String? = Self.plan) throws -> Activity {
        var fields = [#""kind":"permission""#, #""id":"p""#, #""ts":"2027-01-15T08:00:00.000Z""#, #""requestId":"r1""#, #""tool":"ExitPlanMode""#,
                      #""title":"Ready to code?""#, #""summary":"Brew tea""#, #""cwd":"/work/app""#, #""destructive":false"#, #""state":"terminal""#]
        if let plan { fields.append(#""plan":\#(String(decoding: try JSONEncoder().encode(plan), as: UTF8.self))"#) }
        if let planChoices { fields.append(#""planChoices":\#(planChoices)"#) }
        return try FardeskJSON.makeDecoder().decode(Activity.self, from: Data("{\(fields.joined(separator: ","))\(typable)}".utf8))
    }

    private func presentation(typable: String, planChoices: String? = #"["approve_auto","approve_manual","revise"]"#) throws -> TerminalRequestPresentation {
        try #require(TerminalRequestPresentation(try activity(typable: typable, planChoices: planChoices)))
    }

    private func session(replyMode: String) throws -> SessionSummary {
        try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal", "replyMode": replyMode])
    }

    @Test func aTypablePlanShowsTheWholePlanAndTheDialogsButtonsInItsOrderAndWords() throws {
        let shown = try presentation(typable: #","typable":true"#)
        #expect(shown.plan?.plan == Self.plan)
        #expect(shown.planChoices == [.approveAuto, .approveManual, .revise])
        #expect(shown.planChoices.map(\.title) == ["Yes, and use auto mode", "Yes, manually approve edits", "Tell Claude what to change"])
        #expect(shown.planChoices.map(\.decision) == [.approveAuto, .approveManual, .revise])
        #expect(!shown.choices.contains(.allow) && !shown.choices.contains(.deny), "a plan dialog has no Allow and Deny keys")
        #expect(shown.footnote == nil)
        for replyMode in ["composer", "takeover"] {
            let face = CardFace.terminal(shown, session: try session(replyMode: replyMode))
            #expect(face.buttons.last?.kind == .fixIt && face.buttons.last?.role == .secondary, "Fix it: a full flat button under the plan's buttons")
            #expect(shown.whyNotFromHere(for: try session(replyMode: replyMode)) == nil)
        }
    }

    @Test func aPlanTheDaemonCannotTypeStillShowsThePlanWithTakeOverOrFixItAndTheReason() throws {
        // An older daemon (no field, or false: it never types a plan) and a dialog that was not found on the screen.
        for typable in ["", #","typable":false"#] {
            let shown = try presentation(typable: typable, planChoices: #"["approve_manual","revise"]"#)
            #expect(shown.plan?.plan == Self.plan, "the plan text is shown also when it cannot be typed")
            #expect(shown.planChoices.isEmpty && shown.choices.isEmpty, "the hook's choices are no buttons at the computer")
            #expect(shown.footnote == CardWords.answerAtComputer)
            let takeable = try session(replyMode: "takeover")
            #expect(shown.offersTakeover(for: takeable) && shown.whyNotFromHere(for: takeable) == nil)
            #expect(!shown.actions(for: takeable).offersFixIt)
            let reachable = try session(replyMode: "composer")
            #expect(shown.whyNotFromHere(for: reachable) == CardWords.planNotTypable)
            #expect(CardFace.terminal(shown, session: reachable).buttons.map(\.role) == [.primary], "Fix it, the card's one way on")
        }
    }

    @Test func onlyATypablePlanAtTheComputerTakesItsChangeThroughTheComposer() throws {
        #expect(OwnAnswer(try activity(typable: #","typable":true"#)) == .plan(requestID: "r1"))
        #expect(OwnAnswer(try activity(typable: #","typable":false"#)) == nil, "the composer must not answer a plan nobody can type")
        let noChange = try activity(typable: #","typable":true"#, planChoices: #"["approve_manual"]"#)
        #expect(OwnAnswer(noChange) == nil, "the dialog does not offer a change, so the composer does not send one")
    }

    @Test func anOlderAppsDecodingKeepsTheNewChoice() throws {
        guard case .permission(let found) = try activity(typable: #","typable":true"#) else {
            Issue.record("not a permission")
            return
        }
        #expect(found.planChoices == ["approve_auto", "approve_manual", "revise"])
        #expect(PermissionDecision(rawValue: "approve_auto") == .approveAuto)
        let body = try JSONEncoder().encode(PermissionDecisionRequest(decision: .approveAuto, message: nil))
        #expect(try JSONDecoder().decode([String: String].self, from: body) == ["decision": "approve_auto"])
    }

    @Test func thePlanAtTheComputerIsAFeatureOfTheMachine() {
        #expect(MachineFeature(rawValue: "plan-at-terminal") == .planAtTerminal)
    }
}

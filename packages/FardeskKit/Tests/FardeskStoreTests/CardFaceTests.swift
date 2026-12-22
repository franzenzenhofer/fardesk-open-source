import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Owner, 2026-12-02: "Find all cases where Fix it is not a proper button and make it a proper button! DRY code! DRY UI!"
/// Every card that waits for the owner gets its title, notes and buttons from `CardFace`, ordered by one rule: the
/// answers first (the affirmative one solid, Deny red, the other choices flat), then the ways on in one fixed order (Load
/// again, Chat about this, Fix it), each a full button of its own. Fix it is solid only where nothing else is.
struct CardFaceTests {
    private typealias Kind = CardButton.Kind

    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    // MARK: Fixtures

    private func activity(_ name: String, _ overrides: [String: any Sendable] = [:]) throws -> Activity {
        try Fixtures.decode(Activity.self, "Activity", name, overriding: overrides)
    }

    private func permission(_ name: String, _ overrides: [String: any Sendable] = [:]) throws -> PermissionActivity {
        try #require(try activity(name, overrides).permission)
    }

    private func question(_ name: String) throws -> QuestionActivity {
        try #require(try activity(name).question)
    }

    private func dialog(_ overrides: [String: any Sendable] = [:]) throws -> DialogPresentation {
        DialogPresentation(try #require(try activity("dialogColdResumePending", overrides).dialog), now: now)
    }

    private func session(_ name: String, replyMode: String = "composer", _ overrides: [String: any Sendable] = [:]) throws -> SessionSummary {
        try Fixtures.session(name, overriding: overrides.merging(["replyMode": replyMode]) { $1 })
    }

    private func terminal(_ name: String, _ overrides: [String: any Sendable] = [:], replyMode: String) throws -> CardFace {
        let shown = try #require(TerminalRequestPresentation(try activity(name, overrides)))
        return .terminal(shown, session: try session("waitingTerminal", replyMode: replyMode))
    }

    private func attention(_ name: String, replyMode: String = "composer", _ overrides: [String: any Sendable] = [:]) throws -> CardFace {
        let waiting = try session(name, replyMode: replyMode, overrides)
        let card = try #require(AttentionCard.resolve(session: waiting, feedShowsRequest: false, now: now))
        return .attention(card, session: waiting)
    }

    /// The kinds of a face, row by row.
    private func kinds(_ face: CardFace) -> [[Kind]] { face.rows.map { $0.map(\.kind) } }

    private func fixIt(_ face: CardFace) -> CardButton? { face.buttons.first { $0.kind == .fixIt } }

    private static let typedPlan: [[Kind]] = [[.plan(.approveAuto)], [.plan(.approveManual)], [.plan(.revise)]]

    // MARK: Each card kind

    @Test func aPermissionAnsweredHereIsDenyAndAllowInOneRowAndNothingElse() throws {
        let face = CardFace.permission(try permission("permissionPending"))
        #expect(kinds(face) == [[.deny, .allow]])
        #expect(face.rows[0].map(\.role) == [.destructive, .primary])
        #expect(face.rows[0].map(\.title) == [CardWords.deny, CardWords.allow])
        #expect(face.identifier == "permission-card" && face.notes.isEmpty)
    }

    @Test func aPlanApprovalShowsItsChoicesInClaudeCodesOrderTheFirstSolid() throws {
        let face = CardFace.permission(try permission("planPending"))
        #expect(kinds(face) == [[.plan(.approveBypass)], [.plan(.approveManual)], [.plan(.revise)]])
        #expect(face.buttons.map(\.role) == [.primary, .secondary, .secondary])
        #expect(face.buttons.map(\.identifier) == ["plan-approve_bypass", "plan-approve_manual", "plan-revise"])
        #expect(face.buttons.last?.focusesComposer == true, "Tell Claude what to change puts the cursor in the composer")
        #expect(face.identifier == "plan-card" && face.header.title == CardWords.readyToCode)
    }

    @Test func aPlanFromAnOlderDaemonFallsBackToDenyAndAllow() throws {
        let face = CardFace.permission(try permission("planPending", ["planChoices": NSNull()]))
        #expect(kinds(face) == [[.deny, .allow]] && face.identifier == "plan-card")
    }

    @Test func aOneTapQuestionKeepsItsOptionsInTheBodyAndOffersChatAboutThis() throws {
        let face = CardFace.question(try question("questionPending"), answers: nil)
        #expect(kinds(face) == [[.chatAboutThis]])
        #expect(face.buttons[0].role == .secondary && face.buttons[0].identifier == "question-chat-about-this")
        #expect(face.identifier == "question-card" && face.header.title == CardWords.claudeAsks)
    }

    @Test func severalQuestionsSendFirstThenChatAboutThis() throws {
        let asked = try question("questionSeveral")
        var answers = try #require(QuestionAnswers(question: asked, support: .parts))
        let open = CardFace.question(asked, answers: answers)
        #expect(kinds(open) == [[.sendAnswers], [.chatAboutThis]])
        #expect(open.buttons[0].role == .primary && open.buttons[0].identifier == "question-send-answers")
        #expect(!open.buttons[0].isEnabled, "Send answers waits until every question has an answer")
        answers.toggle("PNG", in: 0)
        answers.toggle("Layers", in: 1)
        #expect(CardFace.question(asked, answers: answers).buttons[0].isEnabled)
    }

    @Test func aDialogThisAppKnowsAnswersWithItsOwnButtonsThenFixItFlat() throws {
        let face = CardFace.dialog(try dialog())
        #expect(kinds(face) == [[.dialog("resume")], [.dialog("new_conversation")], [.dialog("compact")], [.dialog("dismiss")], [.fixIt]])
        #expect(face.buttons.map(\.role) == [.primary, .secondary, .secondary, .secondary, .secondary], "the dialog's focused choice is the solid one")
        #expect(face.buttons.map(\.identifier) == ["dialog-resume", "dialog-new_conversation", "dialog-compact", "dialog-dismiss", "dialog-fix-it"])
        #expect(fixIt(face)?.role == .secondary && face.identifier == "dialog-card")
    }

    @Test func aDialogOfAnUnknownKindHasNotNowThenFixItAsItsMainButton() throws {
        let face = CardFace.dialog(try dialog(["dialogKind": "new_kind", "choices": ["dismiss"]]))
        #expect(kinds(face) == [[.dialog("dismiss")], [.fixIt]])
        #expect(face.buttons.map(\.role) == [.secondary, .primary])
        #expect(fixIt(face)?.identifier == "dialog-fix-it")
    }

    @Test func aPermissionAtTheComputerThatCanBeTypedPutsFixItAsAFullFlatButtonUnderDenyAndAllow() throws {
        for replyMode in ["composer", "takeover"] {
            let face = try terminal("permissionAtComputerTypable", replyMode: replyMode)
            #expect(kinds(face) == [[.deny, .allow], [.fixIt]], "\(replyMode)")
            #expect(fixIt(face)?.role == .secondary, "Fix it is never a second black button next to Allow")
            #expect(fixIt(face)?.identifier == "terminal-request-fix-it")
            #expect(face.notes.isEmpty && face.identifier == "terminal-request-card")
        }
    }

    @Test func aPermissionAtTheComputerThatCannotBeTypedSaysWhyWithFixItOrLeavesItToTakeOver() throws {
        let stuck = try terminal("permissionAtComputerOnly", replyMode: "composer")
        #expect(kinds(stuck) == [[.fixIt]] && fixIt(stuck)?.role == .primary, "Fix it is the card's only way on")
        #expect(stuck.notes == [CardWords.permissionNotTypable, CardWords.fixItAsksHere])
        let takeable = try terminal("permissionAtComputerOnly", replyMode: "takeover")
        #expect(kinds(takeable) == [[.fixIt]], "Fix it is always there; its Take over is in the bottom area")
        #expect(takeable.notes == [CardWords.fixItAsksHere])
    }

    @Test func aQuestionAtTheComputerKeepsItsOptionsInTheBodyAndAddsFixItOnlyWhenItCannotBeTyped() throws {
        let typed = try terminal("questionAtComputerTypable", replyMode: "composer")
        #expect(kinds(typed) == [[.chatAboutThis], [.fixIt]] && typed.notes.isEmpty)
        let stuck = try terminal("questionAtComputerTypable", ["typable": false], replyMode: "composer")
        #expect(kinds(stuck) == [[.chatAboutThis], [.fixIt]] && fixIt(stuck)?.role == .primary)
        #expect(stuck.notes == [CardWords.questionNotTypable, CardWords.fixItAsksHere])
        let takeable = try terminal("questionAtComputerTypable", ["typable": false], replyMode: "takeover")
        #expect(kinds(takeable) == [[.chatAboutThis], [.fixIt]] && takeable.notes == [CardWords.fixItAsksHere])
    }

    @Test func aPlanAtTheComputerShowsTheDialogsButtonsThenFixItFlat() throws {
        for replyMode in ["composer", "takeover"] {
            let face = try terminal("planAtComputer", replyMode: replyMode)
            #expect(kinds(face) == Self.typedPlan + [[.fixIt]], "\(replyMode)")
            #expect(face.buttons.map(\.role) == [.primary, .secondary, .secondary, .secondary])
            #expect(face.identifier == "terminal-plan-card" && face.notes.isEmpty)
        }
        let stuck = try terminal("planAtComputer", ["typable": false], replyMode: "composer")
        #expect(kinds(stuck) == [[.fixIt]] && fixIt(stuck)?.role == .primary)
        #expect(stuck.notes == [CardWords.planNotTypable, CardWords.fixItAsksHere])
        let takeable = try terminal("planAtComputer", ["typable": false], replyMode: "takeover")
        #expect(kinds(takeable) == [[.fixIt]] && takeable.notes == [CardWords.fixItAsksHere])
    }

    @Test func aWaitAtTheComputerWithoutARequestSaysWhyWithFixItOrLeavesItToTakeOver() throws {
        let stuck = try attention("waitingTerminal")
        #expect(kinds(stuck) == [[.fixIt]] && fixIt(stuck)?.role == .primary && fixIt(stuck)?.identifier == "fix-it")
        #expect(stuck.notes == [CardWords.atComputerWhy, CardWords.fixItAsksHere])
        #expect(stuck.header.title == CardWords.needsYouAtComputer && stuck.identifier == "attention-card")
        let takeable = try attention("waitingTerminal", replyMode: "takeover")
        #expect(kinds(takeable) == [[.fixIt]] && takeable.notes == [CardWords.fixItAsksHere])
    }

    @Test func aWaitTheAppCannotNameOffersFixItAndSaysSo() throws {
        let face = try attention("waitingPermission", ["waitingFor": NSNull()])
        #expect(kinds(face) == [[.fixIt]] && fixIt(face)?.role == .primary)
        #expect(face.notes == ["Fardesk cannot tell what Claude Code waits for. Tap Fix it: Fardesk gets the chat going again and tells you here."])
        #expect(face.header.title == CardWords.needsYou)
    }

    @Test func aStalledChatOffersFixItAndSaysSo() throws {
        let face = try attention("workingStalled")
        #expect(kinds(face) == [[.fixIt]] && fixIt(face)?.role == .primary)
        let minutes = try #require(face.header.title.split(separator: " ").compactMap { Int($0) }.first)
        #expect(face.notes == ["No progress for \(minutes) min. Tap Fix it: Fardesk gets the chat going again and tells you here."])
    }

    @Test func aRequestStillLoadingOffersLoadAgainOnly() throws {
        for reason in ["permission", "question", "dialog"] {
            let face = try attention("waitingPermission", ["waitingFor": reason])
            #expect(kinds(face) == [[.loadAgain], [.fixIt]] && face.buttons[0].role == .secondary, "\(reason)")
            #expect(face.buttons[0].title == CardWords.loadAgain && face.notes.isEmpty)
        }
    }

    @Test func aFailedNewChatKeepsItsWaysOnTryAgainSolidReportJustAboveClose() {
        let agents = NewChatAgentChoice(agents: ["claude", "codex"].map { AgentInfo(id: $0, displayName: $0.capitalized, capabilities: ["start"]) })
        let context = FailureContext(
            failureId: "f-1", machineID: UUID(), machineName: "Studio", action: "start a chat", reason: "It ended.", surface: .newChat, chatID: nil)
        let plain = CardFace.newChatFailure(NewChatFailure(reason: "It ended.", machine: "Studio", failedAgent: "claude", agents: agents))
        #expect(kinds(plain) == [[.newChat(.tryAgain)], [.newChat(.changeSomething)], [.newChat(.startWith(agentID: "codex", name: "Codex"))], [.newChat(.close)]])
        #expect(plain.buttons.map(\.role) == [.primary, .secondary, .secondary, .secondary])
        #expect(plain.buttons.map(\.identifier) == ["new-chat-try-again", "new-chat-change", "new-chat-start-with-codex", "new-chat-close"])
        #expect(plain.header.tone == .broken && plain.identifier == "new-chat-failure-card")
        let reported = CardFace.newChatFailure(NewChatFailure(reason: "It ended.", machine: "Studio", failedAgent: "claude", agents: agents, context: context))
        #expect(reported.buttons.map(\.kind).suffix(2) == [.report, .newChat(.close)])
    }

    // MARK: A dialog no request describes, read from the screen (#255, feature "screen-dialogs")

    private func screen(_ name: String) throws -> ScreenDialogResult {
        try Fixtures.decode(ScreenDialogResult.self, "ScreenDialogResult", name)
    }

    /// The wait at the computer of a chat with no request, with what the computer read from its screen.
    private func screenFace(_ name: String?, replyMode: String = "composer", outcome: String? = nil) throws -> CardFace {
        let waiting = try session("waitingTerminal", replyMode: replyMode)
        let card = try #require(AttentionCard.resolve(session: waiting, feedShowsRequest: false))
        return .attention(card, session: waiting, screen: try name.map(screen), outcome: outcome)
    }

    @Test func onlyAWaitAtTheComputerOnAMachineThatReadsTheScreenAsksForTheDialog() throws {
        let terminal = try #require(AttentionCard.resolve(session: try session("waitingTerminal"), feedShowsRequest: false))
        #expect(terminal.asksForScreenDialog(machineReadsScreens: true))
        #expect(!terminal.asksForScreenDialog(machineReadsScreens: false), "an older computer: today's card")
        for card in [AttentionCard.needsYou, .stalled(minutes: 3), .loadingRequest("Loading the approval...")] {
            #expect(!card.asksForScreenDialog(machineReadsScreens: true), "\(card)")
        }
        #expect(try screenFace(nil) == (try attention("waitingTerminal")), "nothing read yet: the card of today")
    }

    @Test func aDialogWithChoicesShowsOneFlatButtonPerChoiceThenFixIt() throws {
        let face = try screenFace("choices")
        let read = try #require(try screen("choices").dialog)
        #expect(kinds(face) == [[.screenChoice(dialogID: read.id, digit: "1")], [.screenChoice(dialogID: read.id, digit: "2")], [.fixIt]])
        #expect(face.buttons.map(\.title).prefix(2) == ["1. Default (recommended) Sonnet 5.5 · Efficient for routine tasks", "2. Haiku ✔ Haiku 5.5 · Fastest for quick answers"])
        #expect(face.buttons.map(\.role) == [.secondary, .secondary, .secondary], "the app does not know which choice is the yes; Fix it stays flat under answers")
        #expect(face.buttons.map(\.identifier) == ["screen-dialog-1", "screen-dialog-2", "fix-it"])
        #expect(face.identifier == "screen-dialog-card" && face.header.title == CardWords.needsYouAtComputer)
        #expect(face.notes == [CardWords.fixItAsksHere])
        #expect(face.buttons[0].kind.lock == .allow, "the lock of a permission answer: a typed key can approve something")
        #expect(face.buttons[0].kind.pendingKeys == ["screen-1"])
        let takeable = try screenFace("choices", replyMode: "takeover")
        #expect(kinds(takeable).count == 3 && fixIt(takeable) != nil, "Fix it is always there; Take over is in the bottom area")
    }

    @Test func aDialogWithoutNumberedChoicesIsAnsweredAtTheComputer() throws {
        let face = try screenFace("wordsOnly")
        #expect(kinds(face) == [[.fixIt]] && fixIt(face)?.role == .primary)
        #expect(face.notes == [CardWords.fixItAsksHere])
    }

    /// Claude Code asks this before the chat exists: there is nothing to take over, its two choices are the way on.
    @Test func theTrustQuestionOfAChatThatHasNotStartedOffersItsChoicesAndNoTakeOver() throws {
        let starting = try session("waitingTerminal", replyMode: "takeover", ["capabilities": ["list", "read", "live"]])
        let card = try #require(AttentionCard.resolve(session: starting, feedShowsRequest: false))
        let face = CardFace.attention(card, session: starting, screen: try screen("trustFolder"))
        #expect(face.buttons.map(\.title).prefix(2) == ["1. No, exit", "2. Yes, I trust this folder"])
        #expect(face.notes.isEmpty)
        #expect(ComposerMode(session: starting) == .readOnly(reason: "The chat starts once its question is answered"))
    }

    @Test func aCutDialogSaysSo() throws {
        let face = try screenFace("cut")
        #expect(face.notes == [CardWords.shownCut, CardWords.fixItAsksHere])
        #expect(face.identifier == "screen-dialog-card")
    }

    @Test func aDialogNotShownKeepsTodaysCardWithTheComputersReason() throws {
        let face = try screenFace("none")
        let today = try attention("waitingTerminal")
        #expect(face.identifier == today.identifier && face.rows == today.rows)
        #expect(face.notes == ["the chat does not wait at a dialog at the computer", CardWords.fixItAsksHere])
    }

    @Test func whatATapBroughtStandsFirstUnderTheDialog() throws {
        #expect(try screenFace("choices", outcome: CardWords.typedAtComputer).notes == [CardWords.typedAtComputer, CardWords.fixItAsksHere])
        let refused = "does not show the dialog the phone showed"
        #expect(try screenFace("choices", outcome: refused).notes.first == refused)
    }

    @Test func theMissingChatScreenUsesTheSameStack() {
        let rows = CardFace.stack(answers: CardButton.newChat(ChatMissing.actions), waysOn: [])
        #expect(rows.map { $0.map(\.kind) } == [[.newChat(.tryAgain)], [.newChat(.close)]])
        #expect(rows.map { $0[0].role } == [.primary, .secondary])
    }

    // MARK: The one rule, over every card kind

    private func everyFace() throws -> [CardFace] {
        var faces = [
            CardFace.permission(try permission("permissionPending")),
            CardFace.permission(try permission("planPending")),
            CardFace.question(try question("questionPending"), answers: nil),
            CardFace.question(try question("questionSeveral"), answers: QuestionAnswers(question: try question("questionSeveral"), support: .parts)),
            CardFace.dialog(try dialog()),
            CardFace.dialog(try dialog(["dialogKind": "new_kind", "choices": ["dismiss"]])),
        ]
        for name in ["permissionAtComputerTypable", "permissionAtComputerOnly", "questionAtComputerTypable", "planAtComputer"] {
            for typable in [true, false] {
                for replyMode in ["composer", "takeover"] { faces.append(try terminal(name, ["typable": typable], replyMode: replyMode)) }
            }
        }
        let reasons: [any Sendable] = ["permission", "question", "dialog", "terminal", "unknown", NSNull()]
        for reason in reasons {
            for replyMode in ["composer", "takeover"] { faces.append(try attention("waitingPermission", replyMode: replyMode, ["waitingFor": reason])) }
        }
        faces.append(try attention("workingStalled"))
        for name in ["choices", "trustFolder", "wordsOnly", "cut", "none"] {
            for replyMode in ["composer", "takeover"] { faces.append(try screenFace(name, replyMode: replyMode)) }
        }
        return faces
    }

    @Test func theAnswersComeFirstThenTheWaysOnInTheirOneOrder() throws {
        let order: [Kind] = [.loadAgain, .chatAboutThis, .fixIt]
        for face in try everyFace() {
            let shown = face.buttons.map(\.kind)
            let firstWayOn = shown.firstIndex { order.contains($0) } ?? shown.endIndex
            #expect(shown[firstWayOn...].allSatisfy { order.contains($0) }, "no answer after a way on: \(shown)")
            let ways = Array(shown[firstWayOn...])
            #expect(ways == order.filter { ways.contains($0) }, "the ways on in one order: \(ways)")
        }
    }

    /// Fix it is the card's solid button only where nothing on the card answers what waits ("Not now" answers nothing);
    /// under answers it is flat, also under the screen dialog's choices, none of which is solid.
    @Test func atMostOneButtonIsSolidAndFixItOnlyWhereNothingAnswers() throws {
        for face in try everyFace() {
            #expect(face.buttons.filter { $0.role == .primary }.count <= 1, "\(face.identifier): \(face.buttons.map(\.title))")
            if let fixIt = fixIt(face) {
                let answered = face.buttons.contains { $0.kind.answersTheRequest }
                #expect(fixIt.role == (answered ? .secondary : .primary), "\(face.identifier)")
                #expect(fixIt.title == CardWords.fixIt && fixIt.busyTitle == CardWords.fixItBusy)
            }
        }
    }

    @Test func everyButtonIsAFullRowExceptDenyAndAllowSideBySide() throws {
        for face in try everyFace() {
            for row in face.rows where row.count != 1 {
                #expect(row.map(\.kind) == [.deny, .allow], "\(face.identifier): \(row.map(\.title))")
            }
        }
    }

    @Test func noCardTellsTheOwnerToTapAButtonItDoesNotShow() throws {
        for face in try everyFace() {
            for note in face.notes where note.contains(CardWords.fixIt) {
                #expect(fixIt(face) != nil, "\(face.identifier): \(note)")
            }
            #expect(face.notes.allSatisfy { !$0.contains(CardWords.loadAgain) && !$0.contains(CardWords.chatAboutThis) })
        }
    }

    @Test func aTapMarksItsButtonBusyUnderOneKeyAndAsksTheLockOfItsKind() {
        #expect(CardButton.pendingKey(.allow) == "allow" && CardButton.pendingKey(.allowAlways) == "always" && CardButton.pendingKey(.deny) == "deny")
        let allow = CardFace.stack(answers: CardButton.denyAndAllow, waysOn: []).flatMap { $0 }
        #expect(allow.map(\.kind.pendingKeys) == [["deny"], ["allow", "always"]], "Allow is busy while Always allow is sent too")
        #expect(allow.map(\.busyTitle) == [CardWords.denyBusy, CardWords.allowBusy])
        #expect(allow.map(\.kind.lock) == [.deny, .allow])
        #expect(CardButton.Kind.plan(.approveManual).lock == .plan && CardButton.Kind.option("Tea").lock == .answer)
        #expect(CardButton.Kind.dialog("resume").lock == .answer && CardButton.Kind.sendAnswers.lock == .answer)
        #expect(CardButton.Kind.fixIt.lock == nil && CardButton.Kind.chatAboutThis.lock == nil)
    }
}

private extension Activity {
    var permission: PermissionActivity? { if case .permission(let found) = self { found } else { nil } }
    var question: QuestionActivity? { if case .question(let found) = self { found } else { nil } }
    var dialog: DialogActivity? { if case .dialog(let found) = self { found } else { nil } }
}

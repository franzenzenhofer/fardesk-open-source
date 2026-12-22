import FardeskModels

/// One button of a card that waits for the owner: what a tap does, its words, its look and its accessibility identifier.
/// Decided here, drawn by the app's one button stack.
public struct CardButton: Equatable, Sendable, Identifiable {
    public enum Kind: Hashable, Sendable {
        // The answers: what the request (or the failed start) itself offers.
        case allow, deny
        /// An option of a question; it stands in the card's body with its description and preview, not in the stack.
        case option(String)
        case plan(PlanPresentation.Choice)
        case dialog(String)
        case sendAnswers
        /// A numbered choice of a dialog read from the terminal's screen (#255): typed only into the dialog `dialogID`.
        case screenChoice(dialogID: String, digit: String)
        case newChat(NewChatFailureAction)
        /// The computer's failure report of a failed start, just above its Close; it words itself (`FailureWay`).
        case report
        // The ways on, after every answer, in this order (`CardFace.WayOn`).
        case loadAgain, chatAboutThis, fixIt
        /// Dismisses one wait at the computer for every device (#260); it answers nothing and types nothing.
        case dismiss

        /// What the tap asks the app lock first; nil for a button that does not answer the computer. A key typed into a
        /// dialog read from the screen can approve something (trust a folder, a mode), so it asks as Allow does.
        public var lock: LockedAction? {
            switch self {
            case .allow, .screenChoice: .allow
            case .deny: .deny
            case .plan: .plan
            case .option, .dialog, .sendAnswers: .answer
            case .newChat, .report, .loadAgain, .chatAboutThis, .fixIt, .dismiss: nil
            }
        }

        /// The button answers what waits. "Not now" of a dialog only closes the card; the ways on answer nothing.
        public var answersTheRequest: Bool {
            switch self {
            case .allow, .deny, .option, .plan, .sendAnswers, .screenChoice: true
            case .dialog(let answer): answer != DialogPresentation.dismiss
            case .newChat, .report, .loadAgain, .chatAboutThis, .fixIt, .dismiss: false
            }
        }

        /// The keys of the card's pending choice under which this button shows as the one on its way; the first is the
        /// key its own tap marks. Allow is also busy while "Always allow" (in the card's menu) is.
        public var pendingKeys: [String] {
            switch self {
            case .allow: [CardButton.pendingKey(.allow), CardButton.pendingKey(.allowAlways)]
            case .deny: [CardButton.pendingKey(.deny)]
            case .option(let option): [option]
            case .plan(let choice): [choice.rawValue]
            case .dialog(let answer): [answer]
            case .sendAnswers: ["send"]
            case .screenChoice(_, let digit): ["screen-\(digit)"]
            default: []
            }
        }
    }

    /// Solid black for the answer the eye meets first, flat grey for the others, red words for Deny.
    public enum Role: Equatable, Sendable {
        case primary, secondary, destructive
    }

    public let kind: Kind
    public let title: String
    public let role: Role
    public let identifier: String
    public var isEnabled = true
    /// The request id of the card this button answers; nil for a button that is not tied to a request (the ways on).
    public let requestID: String?

    public init(kind: Kind, title: String, role: Role, identifier: String, requestID: String? = nil, isEnabled: Bool = true) {
        self.kind = kind
        self.title = title
        self.role = role
        self.identifier = identifier
        self.requestID = requestID
        self.isEnabled = isEnabled
    }

    public var id: Kind { kind }

    /// The words while its tap is on its way.
    public var busyTitle: String? {
        switch kind {
        case .allow: CardWords.allowBusy
        case .deny: CardWords.denyBusy
        case .sendAnswers: CardWords.sending
        case .fixIt: CardWords.fixItBusy
        default: nil
        }
    }

    public static func pendingKey(_ decision: PermissionDecision) -> String {
        switch decision {
        case .allowAlways: "always"
        case .deny: "deny"
        default: "allow"
        }
    }

    /// It puts the cursor in the composer, where the owner types (`OwnAnswer`), instead of sending anything.
    public var focusesComposer: Bool { kind == .chatAboutThis || kind == .plan(.revise) }

    public static let denyAndAllow = [
        CardButton(kind: .deny, title: CardWords.deny, role: .destructive, identifier: "card-deny"),
        CardButton(kind: .allow, title: CardWords.allow, role: .primary, identifier: "card-allow"),
    ]

    /// A plan's choices in Claude Code's order; the first is the solid one.
    static func plan(_ choices: [PlanPresentation.Choice], requestID: String) -> [CardButton] {
        choices.map { CardButton(kind: .plan($0), title: $0.title, role: $0 == choices.first ? .primary : .secondary, identifier: "plan-\($0.rawValue)", requestID: requestID) }
    }

    /// The ways on of a start that failed or a chat that is not there, the first the solid one; the computer's report
    /// stands just above Close.
    public static func newChat(_ actions: [NewChatFailureAction], report: Bool = false) -> [CardButton] {
        actions.flatMap { action in
            let button = CardButton(kind: .newChat(action), title: action.title, role: action == actions.first ? .primary : .secondary, identifier: action.identifier)
            return action == .close && report ? [CardButton(kind: .report, title: "", role: .secondary, identifier: "failure-report"), button] : [button]
        }
    }
}

/// Everything a card that waits for the owner shows besides its own content (the command, plan, question or dialog):
/// the title line, the notes under the content and the buttons, row by row (owner, 2026-12-02: "DRY code! DRY UI!").
/// The app draws every card from one of these, in one frame.
public struct CardFace: Equatable, Sendable {
    /// The ways on a card can offer after its answers, in the one order they stand in.
    public enum WayOn: CaseIterable, Sendable {
        case loadAgain, chatAboutThis, fixIt
        /// Dismisses one wait at the computer for every device (#260); it answers nothing and types nothing.
        case dismiss
    }

    public let header: CardHeader
    public let identifier: String
    public let notes: [String]
    public let rows: [[CardButton]]

    public var buttons: [CardButton] { rows.flatMap { $0 } }

    init(header: CardHeader, identifier: String, notes: [String] = [], answers: [CardButton], waysOn: Set<WayOn> = [], fixItIdentifier: String = "fix-it", requestID: String? = nil) {
        self.header = header
        self.identifier = identifier
        self.notes = notes
        rows = Self.stack(answers: answers, waysOn: waysOn, fixItIdentifier: fixItIdentifier, requestID: requestID)
    }

    /// The one order rule of every card: its answers first, in the order the request gives them (Deny and Allow share a
    /// row), then the ways on in `WayOn` order, each a full row. Fix it is the solid button only where nothing on the card
    /// answers what waits ("Not now" answers nothing); under answers it is flat, never a second black button and never
    /// the one black button under answers the app cannot rank (the choices of a dialog read from the screen).
    public static func stack(answers: [CardButton], waysOn: Set<WayOn>, fixItIdentifier: String = "fix-it", requestID: String? = nil) -> [[CardButton]] {
        var rows: [[CardButton]] = []
        for answer in answers {
            if answer.kind == .allow, let last = rows.last, last.map(\.kind) == [.deny] {
                rows[rows.count - 1].append(answer)
            } else {
                rows.append([answer])
            }
        }
        let fixItRole: CardButton.Role = answers.contains { $0.kind.answersTheRequest } ? .secondary : .primary
        for way in WayOn.allCases where waysOn.contains(way) {
            switch way {
            case .loadAgain: rows.append([CardButton(kind: .loadAgain, title: CardWords.loadAgain, role: .secondary, identifier: "attention-load-again")])
            case .chatAboutThis: rows.append([CardButton(kind: .chatAboutThis, title: CardWords.chatAboutThis, role: .secondary, identifier: "question-chat-about-this", requestID: requestID)])
            case .fixIt: rows.append([CardButton(kind: .fixIt, title: CardWords.fixIt, role: fixItRole, identifier: fixItIdentifier)])
            case .dismiss: rows.append([CardButton(kind: .dismiss, title: CardWords.dismiss, role: .secondary, identifier: "attention-dismiss")])
            }
        }
        return rows
    }
}

extension CardFace {
    /// A permission or a plan that can be answered here.
    public static func permission(_ permission: PermissionActivity) -> CardFace {
        let plan = PlanPresentation(permission: permission)
        let answers = plan.map { $0.offersChoices ? CardButton.plan($0.choices, requestID: permission.requestId) : CardButton.denyAndAllow } ?? CardButton.denyAndAllow
        return CardFace(header: .permission(PermissionPresentation(permission: permission)), identifier: plan == nil ? "permission-card" : "plan-card", answers: answers, requestID: permission.requestId)
    }

    /// A question that waits here. Its options stand in the body with their descriptions and previews; `answers` is set
    /// for a question of several parts, which one button sends.
    public static func question(_ question: QuestionActivity, answers: QuestionAnswers?) -> CardFace {
        let send = answers.map { [CardButton(kind: .sendAnswers, title: CardWords.sendAnswers, role: .primary, identifier: "question-send-answers", isEnabled: $0.isComplete)] }
        return CardFace(header: .question, identifier: "question-card", answers: send ?? [], waysOn: QuestionChat.isOffered(for: question) ? [.chatAboutThis] : [], requestID: question.requestId)
    }

    /// A dialog Claude Code asks itself: one button per choice it offers, the focused one solid; Fix it where none answers.
    public static func dialog(_ shown: DialogPresentation) -> CardFace {
        let answers = shown.buttons.map { CardButton(kind: .dialog($0.answer), title: $0.title, role: $0.isFocused ? .primary : .secondary, identifier: "dialog-\($0.answer)") }
        return CardFace(header: .dialog(shown.title), identifier: "dialog-card", answers: answers, waysOn: shown.offersFixIt ? [.fixIt] : [], fixItIdentifier: "dialog-fix-it")
    }

    /// A request handed to the computer (`TerminalRequestPresentation.actions(for:)` decides what it offers).
    /// `dismissable`: the chat's computer dismisses a wait at the computer (feature "dismiss-attention", #260): Dismiss
    /// stands last while the wait is not dismissed; once it is, the header is quiet.
    public static func terminal(_ shown: TerminalRequestPresentation, session: SessionSummary, dismissable: Bool = false) -> CardFace {
        let actions = shown.actions(for: session)
        let answers: [CardButton] = shown.isPermission && !actions.answers.isEmpty
            ? (shown.planChoices.isEmpty ? CardButton.denyAndAllow : CardButton.plan(shown.planChoices, requestID: shown.requestID))
            : []
        var waysOn: Set<WayOn> = actions.offersChat ? [.chatAboutThis] : []
        if actions.offersFixIt { waysOn.insert(.fixIt) }
        if session.offersDismiss(machineDismisses: dismissable) { waysOn.insert(.dismiss) }
        return CardFace(
            header: session.waitDismissed ? .dismissedWait : .terminal, identifier: shown.plan == nil ? "terminal-request-card" : "terminal-plan-card",
            notes: [shown.whyNotFromHere(for: session), shown.footnote].compactMap { $0 },
            answers: answers, waysOn: waysOn, fixItIdentifier: "terminal-request-fix-it", requestID: shown.requestID)
    }

    /// The card of a waiting chat whose feed holds no request card. `screen`: what the computer read of a dialog at the
    /// computer from the terminal's screen (feature "screen-dialogs", #255); nil when not asked (an older computer, not
    /// read yet). `outcome`: what the last tap on one of its choices brought ("Typed at the computer.", or the computer's
    /// refusal). `dismissable`: the chat's computer dismisses a wait at the computer (feature "dismiss-attention", #260):
    /// Dismiss stands last on a wait at the computer that is not dismissed; once it is, the header is quiet (grey).
    public static func attention(
        _ card: AttentionCard, session: SessionSummary, screen: ScreenDialogResult? = nil, outcome: String? = nil, dismissable: Bool = false
    ) -> CardFace {
        let fixIt = card.offersFixIt(for: session)
        var waysOn: Set<WayOn> = fixIt ? [.fixIt] : []
        if case .atComputer = card, session.offersDismiss(machineDismisses: dismissable) { waysOn.insert(.dismiss) }
        let header: CardHeader = session.waitDismissed ? .dismissedWait : .attention(card)
        if case .atComputer = card, let screen, screen.shown, let dialog = screen.dialog {
            // A chat that waits before it exists (trust this folder?) cannot be taken over: its choices are the way on.
            let takesOver = session.isWritable || dialog.choices.isEmpty
            return screenDialog(dialog, header: header, notes: [outcome, dialog.cut ? CardWords.shownCut : nil, takesOver ? CardWords.fixItAsksHere : nil], waysOn: waysOn)
        }
        if card.hasAnswerControl { waysOn.insert(.loadAgain) }
        let tapFixIt = fixIt ? " \(CardWords.tapFixIt)" : ""
        let notShown = screen?.shown == false ? screen?.reason : nil
        let notes: [String] = switch card {
        case .atComputer: [notShown ?? card.whyNotFromHere(for: session), CardWords.fixItAsksHere].compactMap { $0 }
        case .needsYou: [CardWords.cannotTell + tapFixIt]
        case .stalled(let minutes): ["\(StallWords.state(minutes: minutes))." + tapFixIt]
        case .loadingRequest: []
        }
        return CardFace(header: header, identifier: "attention-card", notes: notes, answers: [], waysOn: waysOn)
    }

    /// A dialog read from the screen: its numbered choices are the card's answers, "<digit>. <label>", all flat (the app
    /// does not know which one is the yes); its words are the card's content (the view shows `dialog.text` whole).
    private static func screenDialog(_ dialog: ScreenDialog, header: CardHeader, notes: [String?], waysOn: Set<WayOn>) -> CardFace {
        let answers = dialog.choices.map {
            CardButton(kind: .screenChoice(dialogID: dialog.id, digit: $0.digit), title: "\($0.digit). \($0.label)", role: .secondary, identifier: "screen-dialog-\($0.digit)")
        }
        return CardFace(header: header, identifier: "screen-dialog-card", notes: notes.compactMap { $0 }, answers: answers, waysOn: waysOn)
    }

    /// A start that failed (#217): its ways on, Try again solid, the computer's report just above Close.
    public static func newChatFailure(_ failure: NewChatFailure) -> CardFace {
        CardFace(header: .failure(failure.headline), identifier: "new-chat-failure-card", answers: CardButton.newChat(failure.actions, report: failure.context != nil))
    }
}

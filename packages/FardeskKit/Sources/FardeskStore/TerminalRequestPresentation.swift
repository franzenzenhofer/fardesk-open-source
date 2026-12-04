import FardeskModels

/// A question or permission whose time ran out: Claude Code shows its dialog at the computer. The session keeps showing
/// what the dialog asks, marked "waiting at the computer", and offers answer buttons only when the daemon can type them
/// into the terminal (`typable`); otherwise it says to answer at the computer.
public struct TerminalRequestPresentation: Equatable, Sendable {
    public enum Choice: Hashable, Sendable {
        case option(String)
        case allow
        case deny
        /// A choice of the plan dialog at the computer, typed by the daemon ("plan-at-terminal", #204).
        case plan(PlanPresentation.Choice)
    }

    public let requestID: String
    /// The question, or the tool with a short summary of its input.
    public let text: String
    /// The options of a question, for reading; tapping is only possible through `choices`.
    public let options: [String]
    /// What a tap can send: the option labels of a question, or Allow and Deny. Empty when the daemon cannot type the answer.
    public let choices: [Choice]
    public let isPermission: Bool
    /// A question offers "Chat about this" in any shape; the daemon escapes the dialog at the computer first (#143).
    public let offersChat: Bool
    /// The question with its header, option descriptions and previews; nil for a permission and when there is nothing
    /// beyond the question and its options (the card then looks as before).
    public let details: QuestionDetails?
    /// A plan ("Ready to code?"): the card always shows the whole plan. Its fixed buttons (`planChoices`) only when the
    /// daemon can type them into the dialog at the computer (`typable`, set only by a daemon with "plan-at-terminal");
    /// otherwise the plan text with Take over, or Fix it with the reason (#204). Nil for any other request.
    public let plan: PlanPresentation?

    /// What the card offers (#240): the answers (Deny and Allow, the plan's choices, or the options), "Chat about this",
    /// Fix it. Their order and looks are `CardFace.stack`.
    public struct Actions: Equatable, Sendable {
        public let answers: [Choice]
        public let offersChat: Bool
        public let offersFixIt: Bool
    }

    /// The one decision what a card at the computer offers. A permission or plan the daemon can answer shows its answers
    /// and, under them, Fix it (owner, #240: "Deny + Allow first", then Fix it; 2026-12-02: a full button). A request it
    /// cannot answer has Fix it as its way on, unless the chat can be taken over (its Take over is in the bottom area); a
    /// question it can answer is answered with its options.
    public func actions(for session: SessionSummary) -> Actions {
        let fixIt = hasAnswerControl ? isPermission : !session.can(.takeover)
        return Actions(answers: choices, offersChat: offersChat, offersFixIt: fixIt)
    }

    /// A tap can answer it from here.
    public var hasAnswerControl: Bool { !choices.isEmpty }
    /// Fix it is on the card (see `actions(for:)`).
    public func offersFixIt(for session: SessionSummary) -> Bool { actions(for: session).offersFixIt }

    /// The chat can be taken over; its one Take over button is in the bottom area (`ComposerMode.takeover`).
    public func offersTakeover(for session: SessionSummary) -> Bool { session.can(.takeover) }

    public var footnote: String? { choices.isEmpty ? CardWords.answerAtComputer : nil }

    /// The plan's buttons, in the dialog's order; empty when the daemon cannot type them (#204).
    public var planChoices: [PlanPresentation.Choice] {
        choices.compactMap { if case .plan(let choice) = $0 { choice } else { nil } }
    }

    /// What the card says when nothing on it answers and the chat cannot be taken over (#204: never Fix it alone
    /// without saying why). Nil when a tap answers or Take over is there.
    public func whyNotFromHere(for session: SessionSummary) -> String? {
        guard !hasAnswerControl, !offersTakeover(for: session) else { return nil }
        if plan != nil { return CardWords.planNotTypable }
        return isPermission ? CardWords.permissionNotTypable : CardWords.questionNotTypable
    }

    /// The rule of the design (#204): a request at the computer offers an answer, Take over, or says why it cannot.
    public func isActionable(for session: SessionSummary) -> Bool {
        hasAnswerControl || offersTakeover(for: session) || whyNotFromHere(for: session) != nil
    }

    public init?(_ activity: Activity) {
        switch activity {
        case .question(let question) where question.state == .terminal:
            requestID = question.requestId
            text = question.text
            options = question.options
            choices = question.typable == true ? question.options.map(Choice.option) : []
            isPermission = false
            offersChat = QuestionChat.isOffered(for: question)
            let shown = QuestionDetails(question: question)
            details = shown.hasDetails ? shown : nil
            plan = nil
        case .permission(let permission) where permission.state == .terminal:
            requestID = permission.requestId
            text = permission.summary.isEmpty ? permission.title : "\(permission.tool): \(permission.summary)"
            options = []
            let shownPlan = PlanPresentation(permission: permission)
            plan = shownPlan
            if let shownPlan {
                // A plan is never Allow and Deny here: its dialog has no such keys. Its buttons only when the daemon
                // read them on the dialog at the computer and can type them (`typable`, feature "plan-at-terminal").
                choices = permission.typable == true ? shownPlan.choices.map(Choice.plan) : []
            } else {
                choices = permission.typable == true && permission.plan == nil ? [.deny, .allow] : []
            }
            isPermission = true
            offersChat = false
            details = nil
        default:
            return nil
        }
    }
}

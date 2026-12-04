import FardeskModels

/// The owner's own answer to a card that waits for him (owner, 2026-11-25): while a question or a plan is open, the normal
/// composer is where he types, and its send does what the old "Chat about this" and "Tell Claude what to change"
/// fields did. Nothing else on a card has a text field of its own.
public enum OwnAnswer: Equatable, Sendable {
    /// The text goes to the chat instead of an option ("Chat about this").
    case question(requestID: String)
    /// The text is feedback on the plan ("Tell Claude what to change").
    case plan(requestID: String)

    /// The first open request that takes an own answer, in the order the chat shows its cards; nil when none does.
    public static func target(in feed: SessionFeed) -> OwnAnswer? {
        (feed.pendingRequests + feed.terminalRequests).lazy.compactMap(OwnAnswer.init).first
    }

    init?(_ activity: Activity) {
        switch activity {
        case .question(let question) where QuestionChat.isOffered(for: question):
            self = .question(requestID: question.requestId)
        case .permission(let permission) where Self.takesChange(permission):
            self = .plan(requestID: permission.requestId)
        default:
            return nil
        }
    }

    /// A plan whose change the composer sends: one the phone answers, and one at the computer only when the daemon can
    /// type "Tell Claude what to change" into its dialog (#204).
    private static func takesChange(_ permission: PermissionActivity) -> Bool {
        guard let plan = PlanPresentation(permission: permission), plan.offersChoices else { return false }
        guard permission.state == .terminal else { return true }
        return permission.typable == true && plan.choices.contains(.revise)
    }

    /// What the empty composer says while this card is open.
    public var placeholder: String {
        switch self {
        case .question: "Type your own answer..."
        case .plan: "Tell Claude what to change..."
        }
    }
}

extension AppModel {
    /// Sends the composer's text as the own answer of the open card; false when the machine refused (the card stays).
    @discardableResult
    public func sendOwnAnswer(_ target: OwnAnswer, text: String, in ref: SessionRef) async -> Bool {
        let taken = switch target {
        case .question(let requestID):
            await chatAboutQuestion(requestID: requestID, message: text.isEmpty ? nil : text, in: ref)
        case .plan(let requestID):
            await decidePlan(ref, requestID: requestID, decision: .revise, message: text)
        }
        // The answer went without the outbox: the computer took it, so the composer's draft is done.
        if taken { drafts.clear(draftKey(for: ref)) }
        return taken
    }
}

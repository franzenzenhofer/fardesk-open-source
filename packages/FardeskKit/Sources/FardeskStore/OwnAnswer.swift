import FardeskModels

/// The owner's own answer to a card that waits for him (owner, 2026-11-25): while a question or a plan is open, the normal
/// composer is where he types, and its send does what the old "Chat about this" and "Tell Claude what to change"
/// fields did. Nothing else on a card has a text field of its own.
public enum OwnAnswer: Equatable, Sendable {
    /// The text goes to the chat instead of an option ("Chat about this").
    case question(requestID: String)
    /// The text is feedback on the plan ("Tell Claude what to change").
    case plan(requestID: String)

    /// The request the composer answers. Once the user chose a card (`chosenRequestID`), exactly that request; nil when
    /// it is gone (it ended, or was answered somewhere else), so nothing else is auto-targeted and the user is asked where
    /// the text should go. Without a choice, the first open request that takes an own answer, in the order the chat shows
    /// its cards; nil when none does.
    public static func target(in feed: SessionFeed, chosenRequestID: String? = nil) -> OwnAnswer? {
        let requests = feed.pendingRequests + feed.terminalRequests
        if let chosenRequestID {
            guard let chosen = requests.first(where: { $0.requestID == chosenRequestID }) else { return nil }
            return OwnAnswer(chosen)
        }
        return requests.lazy.compactMap(OwnAnswer.init).first
    }

    /// The request this answer is for.
    public var requestID: String {
        switch self {
        case .question(let requestID), .plan(let requestID): requestID
        }
    }

    /// The request's own words, the line above the composer names the card the owner answers: a question says itself, a
    /// plan says its card title. nil when the request is not in the feed. It lets the owner see exactly which card the
    /// typed answer goes to before he sends it (#546).
    public static func label(for requestID: String, in feed: SessionFeed) -> String? {
        let requests = feed.pendingRequests + feed.terminalRequests
        guard let activity = requests.first(where: { $0.requestID == requestID }) else { return nil }
        switch activity {
        case .question(let question): return question.text
        case .permission(let permission): return PermissionPresentation(permission: permission).cardTitle
        default: return nil
        }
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
        // The answer went without the outbox: its card choice is done, and of the draft only what was submitted. A newer
        // draft saved under the same key while the answer was on its way (new words, a file, a quote) stays (#547).
        if taken {
            feeds.clearChosenCard(for: ref)
            drafts.clearSubmitted(ComposerDraft(text: text), for: draftKey(for: ref))
        }
        return taken
    }
}

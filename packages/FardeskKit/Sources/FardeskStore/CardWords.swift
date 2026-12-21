import FardeskModels

/// The words of every card that waits for the owner, in one place (owner, 2026-12-02: "DRY code! DRY UI!"): the titles,
/// the button words and the sentences more than one card says. A card never words these itself (`CardFace`).
public enum CardWords {
    // Titles
    public static let claudeAsks = "Claude asks"
    public static let readyToCode = "Ready to code?"
    public static let waitingAtComputer = "Waiting at the computer"
    public static let needsYouAtComputer = "Needs you at the computer"
    public static let needsYou = "Needs you"

    // Buttons
    public static let allow = "Allow"
    public static let allowBusy = "Allowed..."
    public static let deny = "Deny"
    public static let denyBusy = "Denied..."
    public static let alwaysAllow = "Always allow"
    public static let sendAnswers = "Send answers"
    public static let sending = "Sending..."
    public static let loadAgain = "Load again"
    public static let chatAboutThis = "Chat about this"
    public static let fixIt = "Fix it"
    public static let fixItBusy = "Fixing it..."
    /// Dismisses one wait at the computer for every device (#260): nothing reaches the dialog.
    public static let dismiss = "Dismiss"

    // Sentences
    /// The question before an Allow of a request that looks destructive, on the card and in the notification that
    /// says why a banner Allow did nothing.
    public static let looksDestructive = "This looks destructive."
    public static let looksDestructiveOpenApp = "\(looksDestructive) Open Fardesk to confirm."
    /// Said on a card that shows the Fix it button (`CardFace`, tested in `CardFaceTests`). Fix it comes from the phone:
    /// no way-out sentence sends the owner to the computer (owner, 2026-12-15, #442; `WayOutWordsTests`).
    public static let tapFixIt = "Tap Fix it: Fardesk gets the chat going again and tells you here."
    /// The line under every wait in the terminal that cannot be answered from here (STATES.md S5b, S5c), and under a
    /// dialog read from the screen that has no numbered choices (#255).
    public static let fixItAsksHere = "Tap Fix it: Fardesk takes the chat over and asks you here."
    public static let shownCut = "Shown cut: too long to answer from here."
    /// After a choice of a dialog read from the screen was typed.
    public static let typedAtComputer = "Typed at the computer."
    /// The wait the app cannot name (#101): it never claims a dialog at the computer.
    public static let cannotTell = "Fardesk cannot tell what Claude Code waits for."
    public static let atComputerWhy = "No request for this dialog reached the phone, so it cannot be answered from here."
    public static let planNotTypable = "Fardesk cannot type into this plan's dialog in the terminal: it did not find it on the screen, or the computer runs an older Fardesk."
    public static let permissionNotTypable = "Fardesk cannot type into this dialog in the terminal: it does not know its keys, or cannot reach the terminal."
    public static let questionNotTypable = "Fardesk cannot type into this question in the terminal: it has several parts, or the terminal cannot be reached."

    // Confirmations
    /// What confirming a destructive answer does, under `looksDestructive` (#530): each answer says how far it reaches.
    public static let confirmAllowOnce = "Allows this request once."
    public static let confirmAllowAlways = "Allows this request every time, without asking."
    public static let confirmChoice = "Sends this choice."

    /// One answer's confirmation (#530): its button names the decision that is really pending, so a tap that says
    /// "Allow" never sends "Always allow".
    public struct Confirmation: Equatable, Sendable {
        public let title: String
        public let message: String
        public let buttonTitle: String
    }

    /// The words that confirm one pending answer: always the answer's own, never a narrower one.
    public static func confirmation(for decision: PermissionDecision) -> Confirmation {
        Confirmation(title: looksDestructive, message: reach(decision), buttonTitle: answerWords(decision))
    }

    /// How far confirming the answer reaches.
    private static func reach(_ decision: PermissionDecision) -> String {
        switch decision {
        case .allow: confirmAllowOnce
        case .allowAlways: confirmAllowAlways
        default: confirmChoice
        }
    }

    /// The decision's own words, the ones on the button the owner tapped.
    private static func answerWords(_ decision: PermissionDecision) -> String {
        switch decision {
        case .allow: allow
        case .allowAlways: alwaysAllow
        case .deny: deny
        case .approveBypass, .approveAuto, .approveManual, .revise:
            PlanPresentation.Choice(rawValue: decision.rawValue)?.title ?? allow
        case .unknown: allow
        }
    }

    /// Shown when the owner attached a file or recording to a card's own answer: the answer route cannot carry it, so
    /// it is never turned into an ordinary message on its own (#549).
    public static let answerCannotCarryAttachments = "Remove the file or recording to answer, or send it as a separate message."
    /// The line above the composer while it answers one open card, before the card's own words (`OwnAnswer.label`).
    public static let answering = "Answering"
    /// The chosen card is no longer waiting: the text stays and the owner chooses where it goes, it is never sent anywhere
    /// of its own accord (#546).
    public static let chosenCardEnded = "This card is no longer waiting. Choose another card or send this as a message."
    /// Turns the composer's draft into a separate message instead of the answer of a card (#546, #549).
    public static let sendAsMessage = "Send as message"
}

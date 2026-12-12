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
    public static let fixItBusy = "Starting a helper..."
    /// Dismisses one wait at the computer for every device (#260): nothing reaches the dialog.
    public static let dismiss = "Dismiss"

    // Sentences
    /// The question before an Allow of a request that looks destructive, on the card and in the notification that
    /// says why a banner Allow did nothing.
    public static let looksDestructive = "This looks destructive."
    public static let looksDestructiveOpenApp = "\(looksDestructive) Open Fardesk to confirm."
    /// Said only on a card that shows the Fix it button (`CardFace`, tested in `CardFaceTests`).
    public static let tapFixIt = "Tap Fix it to have a new Claude check."
    /// The line under every wait at the computer that cannot be answered from here (STATES.md S5b, S5c).
    public static let answerAtComputer = "Or answer at the computer."
    /// Under a dialog read from the screen that has no numbered choices (#255).
    public static let answerAtComputerOnly = "Answer at the computer."
    public static let shownCut = "Shown cut: too long to answer from here."
    /// After a choice of a dialog read from the screen was typed.
    public static let typedAtComputer = "Typed at the computer."
    /// The wait the app cannot name (#101): it never claims a dialog at the computer.
    public static let cannotTell = "Fardesk cannot tell what Claude Code waits for."
    public static let atComputerWhy = "No request for this dialog reached the phone, so it cannot be answered from here."
    public static let planNotTypable = "Fardesk cannot type into this plan's dialog at the computer: it did not find it on the screen, or the computer runs an older Fardesk."
    public static let permissionNotTypable = "Fardesk cannot type into this dialog at the computer: it does not know its keys, or cannot reach the terminal."
    public static let questionNotTypable = "Fardesk cannot type into this question at the computer: it has several parts, or the terminal cannot be reached."
}

import FardeskModels

/// What Fix it knows about a stuck chat when it is tapped (owner, 2026-12-15, #442): Fix it comes from the phone, so the
/// owner is not at the computer. Plain facts, read by `AppModel`, decided by `FixItAction.decide`.
public struct FixItFacts: Equatable, Sendable {
    /// The chat's computer answers now (an offline one cannot take anything over).
    public var machineOnline = true
    /// The chat runs in its terminal and can be taken over from here (`can(.takeover)`).
    public var canTakeover = false
    /// The chat has ended and can be resumed (`can(.resume)`).
    public var canResume = false
    /// The chat takes a message as it is (`can(.message)`).
    public var canMessage = false
    /// The chat waits at a dialog only the computer can answer.
    public var waitsAtComputer = false
    /// A request of the chat is handed to the computer and the daemon cannot type its answer.
    public var requestCannotBeTyped = false
    /// A question, a plan or a permission waits (here or at the computer): it is asked again after a take over.
    public var requestWaiting = false
    /// The words of a failure or of a "Not sent" message (the failed action's reason).
    public var reasons: [String] = []
    /// How many messages of the chat say "Not sent".
    public var notSent = 0

    public init() {}

    /// The chat is stuck in its terminal: it waits there, a request cannot be typed, or a failure said so.
    public var stuckInTerminal: Bool {
        waitsAtComputer || requestCannotBeTyped || reasons.contains(where: FixItAction.saysTerminal)
            || (notSent > 0 && !canMessage)
    }
}

/// What Fix it does first. Only `helper` starts a new Claude; every other case is plain code that gets the chat going
/// again (#442).
public enum FixItAction: Equatable, Sendable {
    /// Take the chat over from its terminal; then ask it to ask again (a request waited), then send every "Not sent" again.
    case takeOver(askAgain: Bool, resend: Bool)
    /// The chat has ended: resume it; then send every "Not sent" again.
    case resume(resend: Bool)
    /// A live chat with "Not sent" messages: send them again.
    case resend
    /// Nothing the app can do itself: a helper chat or the Coordinator (`FixItPlan`).
    case helper

    /// The sentences a daemon refusal uses when a chat must be taken over (the one list of them).
    static let terminalSayings = [
        "take over instead", "take the chat over", "not on the screen", "no longer waits", "taller than the terminal",
        "cannot be typed into", "cannot be read", "open requests", "still open", "cannot be answered from the phone",
    ]

    static func saysTerminal(_ reason: String) -> Bool {
        let lower = reason.lowercased()
        return terminalSayings.contains { lower.contains($0) }
    }

    /// In this order: a chat stuck in its terminal is taken over, an ended chat is resumed, "Not sent" messages of a
    /// live chat go again, anything else goes to a helper.
    public static func decide(_ facts: FixItFacts) -> FixItAction {
        guard facts.machineOnline else { return .helper }
        // A chat that runs in its terminal is taken over whatever the failure said (lead, 2026-12-15): the daemon words its
        // refusals in many ways; `stuckInTerminal` stays as the signal that names why.
        // A terminal chat that only seems slow (it works, nothing failed, nothing waits) is not taken over: that would end
        // its running tool call; a helper looks first.
        if facts.canTakeover, facts.stuckInTerminal || !facts.reasons.isEmpty || facts.notSent > 0 {
            return .takeOver(askAgain: facts.requestWaiting, resend: facts.notSent > 0)
        }
        if facts.canResume { return .resume(resend: facts.notSent > 0) }
        if facts.notSent > 0, facts.canMessage { return .resend }
        return .helper
    }
}

/// The words Fix it says to a chat it took over.
public enum FixItWords {
    public static let askAgain = "Fardesk took this chat over from its terminal because your question could not be answered from the phone. Ask it again, please."
}

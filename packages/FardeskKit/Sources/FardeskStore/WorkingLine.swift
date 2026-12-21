import FardeskModels
import Foundation

/// The sign of life at the end of a chat while the agent works (owner, 2026-11-26: "some kind of dot, dot, dot ...
/// so there is feedback that there is some work going on"). The check marks carry the state of the owner's message
/// (one grey check = the computer has it, one blue = it is in the chat, two blue = the agent has read it), so this
/// sign never says anything else about it: at once it is three moving dots without a word, and only after a long
/// quiet it adds words, taken from the same state as the checks. When the feed knows the step that runs now (the last
/// row of the chat is a running tool), the dots name it, so a message that waits behind it shows what it waits for.
public enum WorkingLine {
    public enum Sign: Equatable, Sendable {
        case dots
        case words(String)
        /// The dots with the short name of the step that runs now, on one line cut at its end. `then`: words that
        /// follow the name after a long quiet; they keep their place while the name gives way.
        case step(String, then: String?)
    }

    /// How long the chat must have been quiet before words join the dots.
    public static let quietSeconds: TimeInterval = 45
    public static let readAndWorking = "Read. Still working on it."
    public static let messageIsNext = "Your message is next."
    public static let notReadYet = "Still working. \(messageIsNext)"

    /// `hasPending`: the owner's message is still in the outbox (on its way, or waiting for the agent's current step). A
    /// message that is the last row of the chat has been read (two blue checks). A running step at the end of the chat
    /// is its own sign of life: no dots next to it, unless a message waits below it. `stepAbove`: the step that runs
    /// above the owner's own rows (`StepsLook.runningStepAboveOwnRows`); its row then shows only its count, so the dots
    /// name the step (ticket 248: one moving sign, the step's words once).
    public static func sign(
        status: SessionStatus, lastBlock: FeedBlock?, hasPending: Bool, quietFor seconds: TimeInterval, stepAbove: String? = nil
    ) -> Sign? {
        guard status == .working else { return nil }
        let quiet = seconds >= quietSeconds
        if let step = runningStep(lastBlock) {
            guard hasPending else { return nil }
            return .step(step, then: quiet ? messageIsNext : nil)
        }
        if let step = stepAbove {
            return .step(step, then: quiet ? (hasPending ? messageIsNext : readAndWorking) : nil)
        }
        guard quiet else { return .dots }
        if hasPending { return .words(notReadYet) }
        if case .user = lastBlock { return .words(readAndWorking) }
        return .dots
    }

    /// Whether the working line offers Fix it (#556): after the quiet words join the dots, the owner gets one recovery
    /// action right there, beside a long-running step's name too. It gives way to a recovery action already on the
    /// screen: the chat's attention card (a stall) and a repair that runs or just finished (the chat's `ChatRepairRow`
    /// shows it), so a quiet chat keeps exactly one reachable action. The tap (`model.repair(.chat(ref))`) checks for
    /// recent activity and real progress before anything is interrupted.
    public static func offersFixIt(quietFor seconds: TimeInterval, attentionOffersFixIt: Bool, repairShown: Bool) -> Bool {
        seconds >= quietSeconds && !attentionOffersFixIt && !repairShown
    }

    /// The short name of the step that runs now ("Running swift test..."), when the chat's last row is a running step.
    public static func runningStep(_ lastBlock: FeedBlock?) -> String? {
        guard case .steps(_, let steps) = lastBlock, steps.isRunning else { return nil }
        return steps.latestText
    }

    /// What a screen reader says for the sign.
    public static func spoken(_ sign: Sign) -> String {
        switch sign {
        case .dots: SessionPresentation.working
        case .words(let words): words
        case .step(let step, let then): [step, then].compactMap(\.self).joined(separator: " ")
        }
    }
}

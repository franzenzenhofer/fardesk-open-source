import FardeskModels
import Foundation

/// What a chat shows for "needs you" when no request card is in its feed (docs/design/STATES.md, Attention).
/// Rule: a session the list counts as "needs you" always opens on something to act on. Request cards (approve,
/// answer, answer at the computer) come from the feed; this covers every waiting session without one, and a
/// working session that has stopped moving.
public enum AttentionCard: Equatable, Sendable {
    /// A dialog is open in the terminal that no request reached the phone for (the daemon only sees Claude's own
    /// "waiting" state): name it and say where to answer it.
    case atComputer(dialog: String)
    /// The session waits but the app cannot tell for what (the reason is missing or from a newer daemon): it does
    /// not claim a terminal dialog (#101), it says "Needs you" and offers Fix it.
    case needsYou
    /// An approval or a question is waiting but its card has not arrived yet: say so and load it again.
    case loadingRequest(String)
    /// The session says "working" but has not moved for this many minutes.
    case stalled(minutes: Int)

    /// The card to show, or nil when the session does not wait or the feed already shows a request card.
    public static func resolve(session: SessionSummary, feedShowsRequest: Bool, now: Date = .now) -> AttentionCard? {
        if session.isStalled, let since = session.stalledSince {
            return .stalled(minutes: StallWords.minutes(since: since, now: now))
        }
        guard session.status == .waiting, !feedShowsRequest else { return nil }
        switch session.waitingFor {
        case .permission?: return .loadingRequest("Loading the approval...")
        case .question?: return .loadingRequest("Loading the question it waits for...")
        case .dialog?: return .loadingRequest("Loading what Claude Code asks...")
        case .terminal?:
            let dialog = SessionPresentation.detail(of: session)
            return .atComputer(dialog: dialog.isEmpty ? "A question is open in its terminal." : dialog)
        case .unknown?, nil: return .needsYou
        }
    }

    /// The card itself offers a control: "Load again" while its request is loading. The others only wait for the
    /// computer or for Fix it.
    public var hasAnswerControl: Bool {
        if case .loadingRequest = self { return true }
        return false
    }

    /// "Fix it" is on the card only where the chat is really stuck (owner, 2026-11-25): a wait the app cannot name, a
    /// chat that stopped moving, or a wait at the computer that cannot be taken over from here. A request that is
    /// loading is not stuck.
    public func offersFixIt(for session: SessionSummary) -> Bool {
        switch self {
        case .needsYou, .stalled: true
        case .loadingRequest: false
        case .atComputer: !session.can(.takeover)
        }
    }

    /// The card asks the computer for the dialog on the chat's screen (#255): a wait at the computer that no request
    /// describes (this card only shows when none is in the feed), on a computer that reads such dialogs.
    public func asksForScreenDialog(machineReadsScreens: Bool) -> Bool {
        if case .atComputer = self { return machineReadsScreens }
        return false
    }

    /// The chat can be taken over from here: a wait at the computer, for a session whose capabilities allow it. The
    /// one Take over button is in the bottom area (`ComposerMode.takeover`), not on the card.
    public func offersTakeover(for session: SessionSummary) -> Bool {
        if case .atComputer = self { return session.can(.takeover) }
        return false
    }

    /// Why a wait at the computer cannot be answered from here, said on the card when the chat cannot be taken over
    /// either (#204): Fix it is then the last resort, never a silent one. Nil for every other card.
    public func whyNotFromHere(for session: SessionSummary) -> String? {
        guard case .atComputer = self, !session.can(.takeover) else { return nil }
        return CardWords.atComputerWhy
    }

    /// The rule of the design (STATES.md): a waiting chat always has something to do. A wait at the computer counts
    /// only with Take over, or with Fix it and the reason it cannot be answered here (#204: Fix it alone is no answer).
    public func isActionable(for session: SessionSummary) -> Bool {
        if case .atComputer = self { return offersTakeover(for: session) || (whyNotFromHere(for: session) != nil && offersFixIt(for: session)) }
        return hasAnswerControl || offersFixIt(for: session) || offersTakeover(for: session)
    }
}

extension SessionSummary {
    /// The session counts in "N needs you": it waits for the human, or it says "working" but has stopped moving
    /// (its chat shows the stalled card and the row an orange badge). One definition for every count.
    public var needsYou: Bool {
        SessionBadge(session: self) == .needsYou
    }

    /// It waits at a dialog only the computer can answer.
    public var waitsAtComputer: Bool { status == .waiting && waitingFor == .terminal }

    /// The owner dismissed this wait at the computer from a phone (#260): it still waits there, but needs nobody. It
    /// leaves every needs-you count, the filter and the orange badge until it waits anew (a new `attentionId`).
    public var waitDismissed: Bool { waitsAtComputer && attentionDismissed }

    /// Dismiss is offered for this wait: one at the computer with its own id, not dismissed yet, on a computer that
    /// knows the feature. A request the phone can answer (permission, question, plan) is answered, not dismissed.
    public func offersDismiss(machineDismisses: Bool) -> Bool {
        machineDismisses && waitsAtComputer && attentionId != nil && !attentionDismissed
    }

    /// The session says "working" but the daemon marked it as not moving: the one stall rule behind the badge, the
    /// glyph, the card and the count.
    public var isStalled: Bool {
        status == .working && stalledSince != nil
    }

    /// This update of the session as the app keeps it after `previous`, the copy it had (#236). A stall needs a turn
    /// that has not moved for the daemon's stall limit, so it can never come in the very update that starts the turn
    /// (the session did not work before): such a stall counts from a line older than the turn. An older daemon sent
    /// one for the moment a chat idle for days was resumed, and the chat flashed "No progress for 8000 min". It is
    /// dropped; a real stall of this turn comes in a later update. Only a single update knows the step before it: a full
    /// list (hello) is taken as it is.
    public func withStallChecked(after previous: SessionSummary) -> SessionSummary {
        guard isStalled, previous.status != .working else { return self }
        var checked = self
        checked.stalledSince = nil
        return checked
    }
}

/// The words for a session that says "working" but does not move.
public enum StallWords {
    /// Whole minutes since `since`, at least 1 (the daemon's stall push counts the same way).
    public static func minutes(since: Date, now: Date) -> Int {
        RelativeTimeFormat.minutes(from: since, to: now)
    }

    public static func state(minutes: Int) -> String { "No progress for \(minutes) min" }
}

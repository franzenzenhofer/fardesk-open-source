import FardeskModels
import Foundation

/// The line above the composer of a stopped chat (docs/design/STATES.md). The chat keeps its composer: sending a message
/// resumes it (`AppModel.resumeAndSend`); "Resume from summary" and "Start fresh" are in the Actions menu
/// (`ChatActionWords`). The line says how long it has stopped; the choice is the user's.
public enum StoppedFooter {
    public static func statusLine(_ session: SessionSummary, now: Date) -> String {
        let ago = UsageLabels.idle(since: session.updatedAt, now: now)
        let words = SessionPresentation.stoppedWords(for: session)
        return session.endedWhile == nil || session.endedWhile == .unknown
            ? "\(words) \(ago) ago. Send a message to continue."
            : "\(words), \(ago) ago. Send a message to continue."
    }
}

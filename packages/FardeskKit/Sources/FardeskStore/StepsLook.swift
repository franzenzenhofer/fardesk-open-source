import Foundation

/// What the steps teaser row shows (ticket 248, one sign of work): a working chat never shows two moving signs, and the
/// running step's words show once.
/// - The step runs and the row is the last thing in the chat (nothing of the owner below it, nothing on its way):
///   `live`, the spinner and "3 steps · Running swift test...". The working line shows nothing.
/// - The step runs and the owner wrote something since (a row below it, or a message on its way): `history`, the
///   count alone, no spinner. The working line's dots carry the step's name.
/// - No step runs (between two steps, or the turn ended): `finished`, the row as before.
public enum StepsLook: Equatable, Sendable {
    case live
    case history
    case finished

    /// From the facts the render has: the steps, whether the row is the last row of the feed, and whether a message
    /// of the owner is still on its way in this chat.
    public static func look(isRunning: Bool, isLastRow: Bool, hasPending: Bool) -> StepsLook {
        guard isRunning else { return .finished }
        return isLastRow && !hasPending ? .live : .history
    }

    /// The row's words: the count alone for history ("3 steps", "1 step"), else the teaser as before.
    public static func text(_ steps: FeedSteps, look: StepsLook) -> String {
        guard look == .history else { return steps.text }
        return steps.count == 1 ? "1 step" : "\(steps.count) steps"
    }

    /// The step that runs now when only the owner's own rows lie below its steps row (sent, or still on their way):
    /// the dots name it, since the row shows only its count. Nil when the newest row that is not the owner's is anything
    /// else, or when nothing of the owner's lies below (the row is then the sign itself).
    public static func runningStepAboveOwnRows(_ items: [FeedItem]) -> String? {
        var ownBelow = false
        for item in items.reversed() {
            switch item.content {
            case .own, .pending:
                ownBelow = true
            case .steps(let steps):
                return ownBelow && steps.isRunning ? steps.latestText : nil
            default:
                return nil
            }
        }
        return nil
    }
}

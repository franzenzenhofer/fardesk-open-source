import Foundation

/// When a typed query runs (chat feel spec 4.5). Pure: the caller passes the time and starts the timer.
/// - While no result is shown, a query runs at once, so a wrong "no results" never flashes.
/// - After that one timer of `coalescing` collects the keys; a key does not restart it. When it fires, the newest
///   words run.
/// - Clearing the field forgets the result: the next words run at once again.
public struct SearchSchedule: Equatable, Sendable {
    public static let coalescing: TimeInterval = 0.1

    public enum Step: Equatable, Sendable {
        /// Run the words now (a newer search cancels the one still running).
        case runNow
        /// Start the one timer; when it fires call `timerFired` and run the newest words.
        case wait(until: Date)
        /// The timer already runs: nothing to do, it picks up these words.
        case keepWaiting
        /// The field is empty: stop everything and show no result.
        case clear
    }

    public private(set) var hasResult = false
    public private(set) var deadline: Date?

    public init() {}

    public mutating func typed(_ query: String, at now: Date) -> Step {
        if query.allSatisfy(\.isWhitespace) {
            hasResult = false
            deadline = nil
            return .clear
        }
        guard hasResult else { return .runNow }
        if deadline != nil { return .keepWaiting }
        let until = now.addingTimeInterval(Self.coalescing)
        deadline = until
        return .wait(until: until)
    }

    /// The timer fired: the caller runs the newest words now.
    public mutating func timerFired() {
        deadline = nil
    }

    /// A search finished and its result is shown.
    public mutating func showedResult() {
        hasResult = true
    }
}

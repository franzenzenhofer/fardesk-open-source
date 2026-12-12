import Foundation

/// What the Older chats screen of one machine knows about its reading, apart from the rows it shows (R15, #427).
/// "No older chats" is only ever said after a read that succeeded; a failed read says so and offers Try again, with
/// or without rows from an earlier read below it.
public struct OlderChatsLoad: Equatable, Sendable {
    /// What the screen says above its rows.
    public enum Status: Equatable, Sendable {
        /// Nothing to show yet: the spinner.
        case reading
        /// The last read failed. `rowsShown`: rows from an earlier read stay below the line and may be out of date.
        case failed(rowsShown: Bool)
        /// The screen's search says its own "no match" (or nothing) here.
        case searching
        /// The machine answered and has no older chats.
        case noOlderChats
        case none
    }

    private var hasRead = false
    private var failed = false
    private var failedBefore = false

    public init() {}

    /// A read starts (the screen opened, Try again, pull to refresh). The failure line goes while it runs.
    public mutating func begin() {
        failedBefore = failed
        failed = false
    }

    /// The read ended. A cancelled read (the screen was left, the pull was let go) is no error: the screen says again
    /// what it said before the read began.
    public mutating func finish(read: Bool, cancelled: Bool) {
        if read {
            hasRead = true
            failed = false
        } else {
            failed = cancelled ? failedBefore : true
        }
    }

    /// `cachedRows`: the model kept rows from an earlier read, so the first frame has something to show.
    public func status(isEmpty: Bool, cachedRows: Bool, searching: Bool) -> Status {
        if failed { return .failed(rowsShown: !isEmpty) }
        if !hasRead && !cachedRows { return .reading }
        if searching { return .searching }
        return hasRead && isEmpty ? .noOlderChats : .none
    }

    public static func failureLine(machine: String, rowsShown: Bool) -> String {
        rowsShown ? "These older chats from \(machine) may be out of date." : "Could not read the older chats from \(machine)."
    }
}

import FardeskModels
import Foundation

/// The one busy pattern of a button: marked busy at once, a second start while it runs does nothing (two taps never
/// start two work runs), and one count per start for the haptic. The app runs it through `Binding<BusyRun>.run`.
public struct BusyRun: Equatable, Sendable {
    public private(set) var isRunning = false
    public private(set) var taps = 0

    public init() {}

    /// Starts a run; false while one runs.
    public mutating func begin() -> Bool {
        guard !isRunning else { return false }
        isRunning = true
        taps += 1
        return true
    }

    public mutating func end() { isRunning = false }
}

/// Rows that leave a list on a tap, before the computer answered, and come back with one line when it does not do it
/// (hidden chats, muted chats, signed-in devices). The list draws its rows without `isRemoved` ones.
public struct OptimisticRemoval<ID: Hashable & Sendable>: Equatable, Sendable {
    public private(set) var removed: Set<ID> = []
    /// The line under the list after a refusal, and the row it belongs to; cleared by the next tap.
    public private(set) var failure: (id: ID, text: String)?
    /// One count per tap, for the haptic.
    public private(set) var taps = 0

    public init() {}

    public func isRemoved(_ id: ID) -> Bool { removed.contains(id) }

    /// The row leaves; false when it already left and its answer has not come.
    public mutating func begin(_ id: ID) -> Bool {
        guard !removed.contains(id) else { return false }
        failure = nil
        taps += 1
        removed.insert(id)
        return true
    }

    /// The computer answered. Done: the row stays away. Not done: it comes back and `refusal` says so; nil when the
    /// model's own notice already says it (one sentence per failure).
    public mutating func finish(_ id: ID, done: Bool, refusal: String?) {
        guard !done else { return }
        removed.remove(id)
        failure = refusal.map { (id, $0) }
    }

    /// The list read again no longer has the row, so its mark is not needed any more.
    public mutating func forget(_ id: ID) { removed.remove(id) }

    /// Keeps only the marks of rows the list still has.
    public mutating func keep(only ids: Set<ID>) { removed.formIntersection(ids) }

    public static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.removed == rhs.removed && lhs.taps == rhs.taps && lhs.failure?.id == rhs.failure?.id && lhs.failure?.text == rhs.failure?.text
    }
}

/// The one sentence of a list row whose action the computer did not do (restore, unmute, revoke): which computer,
/// what it did not do, and that nothing changed.
public enum RowRefusal {
    public static func sentence(machine: String, didNot action: String) -> String {
        "\(machine) did not \(action), so nothing changed."
    }
}

extension ChatActionWords {
    /// Said on the list at once when an action of a chat starts there: `Resume: "Fix the login"...`.
    public static func started(_ action: String, title: String) -> String {
        "\(action): \"\(title)\"..."
    }

    /// Said on the list when that action did not work; the chat says why.
    public static func failed(_ action: String, title: String) -> String {
        "\(action) failed for \"\(title)\". Open the chat to see why."
    }
}

/// A chat that is muted on one of the machines, for Settings > Notifications.
public struct MutedChat: Identifiable, Equatable, Sendable {
    public let ref: SessionRef
    public let title: String
    public let machine: String
    public var id: SessionRef { ref }
}

extension AppState {
    /// Every muted chat, machine by machine in the list's order.
    public var mutedChats: [MutedChat] {
        machines.flatMap { machine in
            machine.sessions.filter(\.muted).map {
                MutedChat(ref: SessionRef(machineID: machine.id, sessionID: $0.id), title: $0.title, machine: machine.shownName)
            }
        }
    }
}

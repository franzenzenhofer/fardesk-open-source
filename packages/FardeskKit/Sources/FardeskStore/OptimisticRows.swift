import FardeskModels

/// What the user just did to rows of one machine's list, shown at once, before the machine confirmed it
/// (owner, 2026-11-24: act first, tell the machine after, undo on a refusal).
///
/// The marks here only change what the list shows; the sessions the machine sent stay as they are. Each mark ends
/// by itself when the machine's own list says the same (`settle`), or is taken back when the machine refuses.
public struct OptimisticRows: Equatable, Sendable {
    /// Stopped chats removed from the list on this device.
    public private(set) var removed: Set<String> = []
    /// Chats the user ended on this device that the machine still reports as running.
    public private(set) var ending: Set<String> = []

    public init() {}

    mutating func remove(_ id: String) { removed.insert(id) }
    mutating func restore(_ id: String) { removed.remove(id) }
    mutating func end(_ id: String) { ending.insert(id) }
    mutating func endFailed(_ id: String) { ending.remove(id) }

    /// Forgets every mark the machine's list has caught up with: a removed chat that it no longer lists or that
    /// runs again, an ending chat that stopped or is gone.
    mutating func settle(with sessions: [SessionSummary]) {
        guard !removed.isEmpty || !ending.isEmpty else { return }
        let stopped = Set(sessions.lazy.filter { $0.status == .ended }.map(\.id))
        removed.formIntersection(stopped)
        ending.formIntersection(Set(sessions.map(\.id)).subtracting(stopped))
    }
}

import Foundation

/// The one owner of this phone's relay work (R10): turning on, syncing, turning off and finishing a cleanup run one after
/// another in the order they were asked for, never side by side. A turn-off makes every earlier turn-on stale at once, before
/// it waits its turn: a registration that answers after it is ended instead of kept.
@MainActor
@Observable
public final class RelayWork {
    /// Moves on with every turn-off. A turn-on remembers the generation it was asked in and stops when it has moved on.
    public private(set) var generation = 0
    /// The operations queued or running.
    public private(set) var pending = 0
    /// What the last turn-off or cleanup left: its failures, and whether something is still to be removed (R09).
    public internal(set) var cleanup: RelayReport?
    @ObservationIgnored private var tail: Task<Void, Never>?

    public init() {}

    /// Settings shows a spinner and holds the toggle while this is true.
    public var isWorking: Bool { pending > 0 }

    /// Makes every turn-on asked for until now stale.
    func invalidate() { generation += 1 }

    func isCurrent(_ asked: Int) -> Bool { asked == generation }

    /// Runs `operation` after every operation asked for before it, and returns its result.
    func run<Result: Sendable>(_ operation: @escaping @MainActor () async -> Result) async -> Result {
        pending += 1
        defer { pending -= 1 }
        let previous = tail
        let work = Task { @MainActor in
            await previous?.value
            return await operation()
        }
        tail = Task { @MainActor in _ = await work.value }
        return await work.value
    }
}

/// The actions that run right now, by key: a second start of the same action while the first runs is turned away, so a
/// double tap starts one helper chat or one resume, not two (#383). The caller ends its key in a `defer`.
struct InFlight<Key: Hashable & Sendable>: Sendable {
    private var running: Set<Key> = []

    /// True when `key` did not run and runs now; false when it already runs (the caller then does nothing).
    mutating func begin(_ key: Key) -> Bool {
        running.insert(key).inserted
    }

    mutating func end(_ key: Key) {
        running.remove(key)
    }

    func contains(_ key: Key) -> Bool {
        running.contains(key)
    }
}

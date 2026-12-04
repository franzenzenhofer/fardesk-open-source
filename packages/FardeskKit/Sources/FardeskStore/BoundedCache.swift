import Synchronization

/// A memory cache for pictures, safe from any thread: at most `limit` values, the least recently used going first, and
/// optionally at most `costLimit` in total (each value's `cost`, for example its bytes). When the app leaves the screen,
/// `shrinkForBackground` keeps only the `backgroundLimit` newest, so a suspended app holds little and the screen it
/// comes back to still draws at once. The lock is held only to look up and to store, never while decoding.
public final class BoundedCache<Key: Hashable & Sendable, Value: Sendable>: Sendable {
    public let limit: Int
    public let backgroundLimit: Int
    private let costLimit: Int
    private let cost: @Sendable (Value) -> Int
    private let state: Mutex<(entries: LRUCache<Key, Value>, total: Int)>

    public init(limit: Int, backgroundLimit: Int, costLimit: Int = .max, cost: @escaping @Sendable (Value) -> Int = { _ in 0 }) {
        precondition(backgroundLimit <= limit, "the background keeps fewer values than the foreground")
        self.limit = limit
        self.backgroundLimit = backgroundLimit
        self.costLimit = costLimit
        self.cost = cost
        state = Mutex((LRUCache(limit: limit), 0))
    }

    public var count: Int { state.withLock { $0.entries.count } }

    /// The total cost of the values held.
    public var totalCost: Int { state.withLock { $0.total } }

    /// The value for `key`, which becomes the most recently used; nil when it is not held.
    public func value(for key: Key) -> Value? {
        state.withLock { $0.entries.value(for: key) }
    }

    /// Holds `value` as the most recently used; older values go while the count or the total cost is over its limit
    /// (the newest value always stays, also when it alone costs more).
    public func set(_ value: Value, for key: Key) {
        state.withLock { state in
            state.total += cost(value) - (state.entries.set(value, for: key).map(cost) ?? 0)
            while state.total > costLimit, state.entries.count > 1, let gone = state.entries.removeOldest() {
                state.total -= cost(gone)
            }
        }
    }

    /// Keeps only the `backgroundLimit` most recently used values.
    public func shrinkForBackground() {
        state.withLock { state in
            state.total -= state.entries.trim(to: backgroundLimit).reduce(0) { $0 + cost($1) }
        }
    }
}

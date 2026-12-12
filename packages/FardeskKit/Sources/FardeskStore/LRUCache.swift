/// A cache of at most `limit` values that drops the one used least recently. Every read and write is O(1): the entries
/// sit in a doubly linked list held in an array, newest at the head. Not thread-safe by itself; `MarkdownCache` wraps
/// it in a lock.
public struct LRUCache<Key: Hashable & Sendable, Value: Sendable>: Sendable {
    private struct Entry: Sendable {
        let key: Key
        /// Nil once the entry left the cache: its slot waits in `free`, and the value must not stay alive with it.
        var value: Value?
        var newer: Int?
        var older: Int?
    }

    public let limit: Int
    private var entries: [Entry] = []
    private var slots: [Key: Int] = [:]
    private var newest: Int?
    private var oldest: Int?
    /// Slots whose value was removed, used again before the array grows.
    private var free: [Int] = []

    public init(limit: Int) {
        precondition(limit > 0, "a cache holds at least one value")
        self.limit = limit
    }

    public var count: Int { slots.count }

    /// The keys from the most to the least recently used.
    public var keys: [Key] {
        var keys: [Key] = []
        var slot = newest
        while let current = slot {
            keys.append(entries[current].key)
            slot = entries[current].older
        }
        return keys
    }

    /// The value for `key`, which becomes the most recently used; nil when it is not held.
    public mutating func value(for key: Key) -> Value? {
        guard let slot = slots[key] else { return nil }
        moveToFront(slot)
        return entries[slot].value
    }

    /// Holds `value` for `key` as the most recently used; when full, the least recently used goes. Returns the value
    /// that is no longer held: the one `value` replaced, or the one that went to make room.
    @discardableResult
    public mutating func set(_ value: Value, for key: Key) -> Value? {
        if let slot = slots[key] {
            let replaced = entries[slot].value
            entries[slot].value = value
            moveToFront(slot)
            return replaced
        }
        if let reusable = free.popLast() {
            place(Entry(key: key, value: value), at: reusable)
            return nil
        }
        guard entries.count == limit, let reused = oldest else {
            entries.append(Entry(key: key, value: value))
            slots[key] = entries.count - 1
            link(entries.count - 1)
            return nil
        }
        let evicted = entries[reused].value
        unlink(reused)
        slots[entries[reused].key] = nil
        place(Entry(key: key, value: value), at: reused)
        return evicted
    }

    /// Lets the least recently used value go and returns it; nil when the cache is empty.
    @discardableResult
    public mutating func removeOldest() -> Value? {
        guard let slot = oldest else { return nil }
        unlink(slot)
        slots[entries[slot].key] = nil
        free.append(slot)
        let removed = entries[slot].value
        entries[slot].value = nil
        return removed
    }

    /// Keeps only the `count` most recently used values and returns the ones that went, oldest first.
    @discardableResult
    public mutating func trim(to count: Int) -> [Value] {
        var removed: [Value] = []
        while self.count > max(0, count), let value = removeOldest() { removed.append(value) }
        return removed
    }

    private mutating func place(_ entry: Entry, at slot: Int) {
        entries[slot] = entry
        slots[entry.key] = slot
        link(slot)
    }

    private mutating func moveToFront(_ slot: Int) {
        guard slot != newest else { return }
        unlink(slot)
        link(slot)
    }

    private mutating func unlink(_ slot: Int) {
        let (newer, older) = (entries[slot].newer, entries[slot].older)
        if let newer { entries[newer].older = older } else { newest = older }
        if let older { entries[older].newer = newer } else { oldest = newer }
        entries[slot].newer = nil
        entries[slot].older = nil
    }

    private mutating func link(_ slot: Int) {
        entries[slot].older = newest
        if let newest { entries[newest].newer = slot }
        newest = slot
        if oldest == nil { oldest = slot }
    }
}

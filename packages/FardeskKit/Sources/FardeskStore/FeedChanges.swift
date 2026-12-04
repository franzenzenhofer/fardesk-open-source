/// How a render differs from the render shown before it, row by row, by id (chat feel spec 1.6 and 1.7).
///
/// Each row of the new render is unchanged, has a changed state (its delivery mark, the place of a message in flight),
/// a changed appearance (its content or its height) or is new; a row of the old render that is gone is removed.
/// The classing reads the row builder's reuse rule instead of comparing contents again: a row the build kept is the
/// same instance in both renders, so "unchanged" is one pointer compare; only the rows the build made anew are compared
/// by their block.
///
/// What the feed does with it (`animatedInserts`): only rows added at the very end, while the feed follows its end,
/// may animate their arrival (the new own bubble, the new answer). Everything else lands with animation off.
public struct FeedChanges: Equatable, Sendable {
    public enum Change: Equatable, Sendable {
        case stateChanged
        case appearanceChanged
        case inserted
    }

    /// The first render of a feed view: drawn as a whole, nothing animates.
    public let isReload: Bool
    /// The rows that changed, by id; an unchanged row is not listed.
    public let rows: [String: Change]
    /// The ids of the old render that the new one does not hold.
    public let removed: Set<String>
    /// The new rows after the last row that was there before, in drawing order (messages in flight that stay at the
    /// end do not count as "there before": a new answer above a waiting bubble is still at the end).
    public let insertedAtEnd: [String]

    public static let reload = FeedChanges(isReload: true, rows: [:], removed: [], insertedAtEnd: [])

    private init(isReload: Bool, rows: [String: Change], removed: Set<String>, insertedAtEnd: [String]) {
        self.isReload = isReload
        self.rows = rows
        self.removed = removed
        self.insertedAtEnd = insertedAtEnd
    }

    /// The changes from `old` (the items shown, nil before the first render) to `new`.
    public init(from old: [FeedItem]?, to new: [FeedItem]) {
        guard let old else {
            self = .reload
            return
        }
        var lookup = FeedRowLookup(old)
        var rows: [String: Change] = [:]
        var matched = 0
        for (index, item) in new.enumerated() {
            guard let position = lookup.position(of: item.id) else {
                rows[item.id] = .inserted
                continue
            }
            matched += 1
            let before = index > 0 ? new[index - 1].id : nil
            let wasBefore = position > 0 ? old[position - 1].id : nil
            if let change = Self.change(from: old[position], to: item, placeKept: before == wasBefore) { rows[item.id] = change }
        }
        let removed = matched == old.count ? [] : Set(old.map(\.id)).subtracting(new.map(\.id))
        self.init(isReload: false, rows: rows, removed: removed, insertedAtEnd: Self.atEnd(new, rows))
    }

    /// Nothing to do: no row changed, came or went.
    public var isEmpty: Bool { !isReload && rows.isEmpty && removed.isEmpty }

    /// The rows whose arrival may animate: the rows added at the very end, while the feed follows its end, when nothing
    /// else came or went in the same update (older rows above, a page, a message in flight replaced by its row).
    public func animatedInserts(following: Bool) -> Set<String> {
        guard following, !isReload, removed.isEmpty, !insertedAtEnd.isEmpty else { return [] }
        let inserted = rows.values.count { $0 == .inserted }
        return inserted == insertedAtEnd.count ? Set(insertedAtEnd) : []
    }

    /// A row of a block: the same instance is unchanged; the same block with another state has a new state; anything
    /// else (another block, the same block measured to another height) looks different. A message in flight never
    /// changes its words: another state or another place is a state change.
    private static func change(from old: FeedItem, to new: FeedItem, placeKept: Bool) -> Change? {
        if old === new { return nil }
        if let message = new.pendingMessage {
            return message == old.pendingMessage && placeKept ? nil : .stateChanged
        }
        guard old.block == new.block else { return .appearanceChanged }
        if old.size != new.size { return .appearanceChanged }
        return old.state == new.state ? nil : .stateChanged
    }

    /// The inserted rows after the last row of a block that was there before.
    private static func atEnd(_ new: [FeedItem], _ rows: [String: Change]) -> [String] {
        var ids: [String] = []
        for item in new.reversed() {
            if rows[item.id] == .inserted {
                ids.append(item.id)
            } else if item.pendingMessage == nil {
                break
            }
        }
        return ids.reversed()
    }
}

/// Finds the row of an id among the rows of an earlier render. The rows of two renders are nearly always in the same
/// order (rows arrive at the end), so the row after the last one found is tried first; only when that misses is an index
/// of all ids made, once per lookup.
struct FeedRowLookup {
    let rows: [FeedItem]
    private var cursor: Int
    private var index: [String: Int]?

    init(_ rows: [FeedItem], from start: Int = 0) {
        self.rows = rows
        cursor = start
    }

    /// Where the row with `id` is in `rows`; nil when it is not there.
    mutating func position(of id: String) -> Int? {
        if cursor < rows.count, rows[cursor].id == id {
            cursor += 1
            return cursor - 1
        }
        // Every earlier row was matched in order: the rest of the ids are new rows at the end.
        if cursor == rows.count, index == nil { return nil }
        if index == nil {
            index = Dictionary(rows.indices.map { (rows[$0].id, $0) }, uniquingKeysWith: { first, _ in first })
        }
        guard let found = index?[id] else { return nil }
        cursor = found + 1
        return found
    }

    /// The row with `id`; nil when it is not there.
    mutating func item(_ id: String) -> FeedItem? {
        position(of: id).map { rows[$0] }
    }
}

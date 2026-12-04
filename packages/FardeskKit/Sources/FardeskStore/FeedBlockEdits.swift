import Synchronization

/// Which of a feed's blocks each change touched, so a reader that built rows from an earlier state of the same feed
/// rebuilds only from the first block that may differ (`FeedItems.make`), not the whole feed.
///
/// Every change of the blocks notes the index from which they were rebuilt; the blocks before it are the same values
/// at the same places. A feed made anew (a replaced page, a cache restored) is another lineage: nothing carries over.
public struct FeedBlockEdits: Sendable {
    /// How many changes of the blocks are remembered; a reader further behind compares every block.
    static let remembered = 64

    private static let lineages = Atomic<Int>(0)

    private let lineage: Int
    /// The changes of the blocks so far.
    private var count = 0
    /// The first index each of the last `remembered` changes rebuilt from, oldest first.
    private var firstChanged: [Int] = []

    init() {
        lineage = Self.lineages.add(1, ordering: .relaxed).newValue
    }

    /// The blocks were rebuilt from `index` to the end.
    mutating func changed(from index: Int) {
        count += 1
        firstChanged.append(index)
        if firstChanged.count > Self.remembered { firstChanged.removeFirst() }
    }

    /// How many leading blocks are the same as when `earlier` was read: the first index a change since then rebuilt
    /// from (`Int.max` when nothing changed), or 0 when `earlier` is of another feed or too far behind.
    func unchangedBlocks(since earlier: FeedBlockEdits) -> Int {
        guard earlier.lineage == lineage, earlier.count <= count, count - earlier.count <= firstChanged.count else { return 0 }
        return firstChanged.suffix(count - earlier.count).min() ?? Int.max
    }
}

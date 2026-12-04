import FardeskStore
import Foundation

/// What the order of hits reads, and nothing else: the index ranks every match with it before it marks a single word.
/// Best field first, then needs you, working, your turn, stopped, then the newest; equal ones by chat, so the order is
/// the same on every run.
struct SearchRank: Comparable {
    let field: SearchField
    let state: SearchState
    let time: Date
    let chat: SessionRef

    static func < (lhs: SearchRank, rhs: SearchRank) -> Bool {
        if lhs.field != rhs.field { return lhs.field < rhs.field }
        if lhs.state != rhs.state { return lhs.state < rhs.state }
        if lhs.time != rhs.time { return lhs.time > rhs.time }
        return (lhs.chat.machineID.uuidString, lhs.chat.sessionID) < (rhs.chat.machineID.uuidString, rhs.chat.sessionID)
    }
}

/// One section of items before it becomes a `SearchSection`: the best items it shows, in order, and how many it leaves
/// out.
struct SearchSplit<Item> {
    let kind: SearchSectionKind
    let kept: [Item]
    let more: Int

    /// `items` (in any order) split into Live and Stopped, each the first `limit` items in the order of `ranked`.
    static func sections(
        _ items: [Item], limit: Int, state: (Item) -> SearchState, by ranked: (Item, Item) -> Bool
    ) -> [SearchSplit] {
        SearchSectionKind.allCases.map { kind in
            let best = items.filter { state($0).isLive == (kind == .live) }.best(limit, by: ranked)
            return SearchSplit(kind: kind, kept: best.kept, more: best.count - best.kept.count)
        }
    }
}

extension Sequence {
    /// The first `limit` elements in the order of `ranked`, and how many elements there were: one pass that keeps the
    /// best so far in order, so a broad word over thousands of chats never sorts them all.
    func best(_ limit: Int, by ranked: (Element, Element) -> Bool) -> (kept: [Element], count: Int) {
        var kept: [Element] = []
        var count = 0
        for element in self {
            count += 1
            if kept.count >= limit, let last = kept.last, !ranked(element, last) { continue }
            var low = 0
            var high = kept.count
            while low < high {
                let middle = (low + high) / 2
                if ranked(element, kept[middle]) { high = middle } else { low = middle + 1 }
            }
            kept.insert(element, at: low)
            if kept.count > limit { kept.removeLast() }
        }
        return (kept, count)
    }
}

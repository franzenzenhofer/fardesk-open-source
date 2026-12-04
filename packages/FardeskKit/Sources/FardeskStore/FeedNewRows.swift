import Foundation

/// The count on the feed's "new" pill (round 12 row 2.10, part; ticket 182): the rows that arrived at the end while
/// the owner reads further up. Counted from the render's block ids against the last block that was in sight when the
/// feed stopped following its end; nothing is observed while drawing.
public enum FeedNewRows {
    /// The most the pill names; more reads "99+ new".
    public static let most = 99

    /// The blocks after `lastSeenID`. Zero when nothing was seen yet, or when that block is gone (the feed was loaded
    /// anew): the pill then says only that there is something new.
    public static func count(blockIDs: [String], lastSeenID: String?) -> Int {
        guard let lastSeenID, let index = blockIDs.lastIndex(of: lastSeenID) else { return 0 }
        return blockIDs.count - index - 1
    }

    /// "1 new", "3 new", "99+ new"; "New activity" when the count is not known.
    public static func words(count: Int) -> String {
        switch count {
        case ..<1: "New activity"
        case ...most: "\(count) new"
        default: "\(most)+ new"
        }
    }
}

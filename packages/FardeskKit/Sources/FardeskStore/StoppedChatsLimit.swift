import FardeskModels
import Foundation

/// How many stopped chats one computer's list shows (owner, 2026-11-26): stopped chats fill the list up to
/// `listRows` rows, and there are always up to `alwaysShown` of them, so at most max(5, 10 - live chats). Every other
/// stopped chat is in Older chats. A pinned chat and a chat that needs the owner are never counted and never cut.
/// The app's own rule on top of what the daemon lists; the daemon does not change.
public enum StoppedChatsLimit {
    public static let listRows = 10
    public static let alwaysShown = 5

    /// The most stopped chats the list shows next to `live` counted live chats.
    public static func limit(live: Int) -> Int {
        max(alwaysShown, listRows - live)
    }

    /// The ids of the stopped chats the list leaves out: the counted stopped chats beyond the limit, the oldest first
    /// to go. `stoppedAt` is when each chat stopped (the list's sort time); a missing one falls back to `updatedAt`.
    public static func cut(_ sessions: [SessionSummary], stoppedAt: [String: Date] = [:]) -> Set<String> {
        let live = sessions.count { $0.status != .ended && !$0.label.pinned && !$0.needsYou }
        let stopped = sessions.filter { $0.status == .ended && !$0.label.pinned }
        guard stopped.count > limit(live: live) else { return [] }
        let newestFirst = stopped.sorted { lhs, rhs in
            let (left, right) = (stoppedAt[lhs.id] ?? lhs.updatedAt, stoppedAt[rhs.id] ?? rhs.updatedAt)
            return left != right ? left > right : lhs.id < rhs.id
        }
        return Set(newestFirst.dropFirst(limit(live: live)).map(\.id))
    }
}

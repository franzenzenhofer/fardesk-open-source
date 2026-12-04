import FardeskModels
import Foundation

/// One order for every front end (list, CLI, needs-you views): the groups of `SessionBadge.listGroup`.
public enum SessionOrdering {
    /// The list order without a `sortedAt` map: the daemon's `updatedAt` decides inside a group.
    public static func sorted(_ sessions: [SessionSummary]) -> [SessionSummary] {
        listOrder(sessions, sortedAt: [:])
    }

    /// The order of the session list: needs-you first (waiting or stalled), then live sessions (working and idle share one group, so a
    /// finished turn does not jump groups), then ended. Inside a group the newest `sortedAt` (the last event that
    /// matters to the user, never the daemon's per-line `updatedAt`) comes first, then title, then id.
    public static func listOrder(_ sessions: [SessionSummary], sortedAt: [String: Date]) -> [SessionSummary] {
        sessions.sorted { lhs, rhs in
            let (leftGroup, rightGroup) = (listGroup(lhs), listGroup(rhs))
            if leftGroup != rightGroup { return leftGroup < rightGroup }
            let (leftTime, rightTime) = (sortedAt[lhs.id] ?? lhs.updatedAt, sortedAt[rhs.id] ?? rhs.updatedAt)
            if leftTime != rightTime { return leftTime > rightTime }
            let (leftTitle, rightTitle) = (lhs.displayTitle.lowercased(), rhs.displayTitle.lowercased())
            if leftTitle != rightTitle { return leftTitle < rightTitle }
            return lhs.id < rhs.id
        }
    }

    private static func listGroup(_ session: SessionSummary) -> Int {
        SessionBadge(session: session).listGroup
    }
}

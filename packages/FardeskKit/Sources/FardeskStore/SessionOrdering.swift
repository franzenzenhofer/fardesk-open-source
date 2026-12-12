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
        // The group, the time and the lowercased title once per session, not on every comparison of the sort.
        sessions
            .map { SortKey(session: $0, sortedAt: sortedAt) }
            .sorted { lhs, rhs in
                if lhs.group != rhs.group { return lhs.group < rhs.group }
                if lhs.time != rhs.time { return lhs.time > rhs.time }
                if lhs.title != rhs.title { return lhs.title < rhs.title }
                return lhs.session.id < rhs.session.id
            }
            .map(\.session)
    }

    /// Newest first by `at` (a missing time falls back to `updatedAt`), ties by id: the order of every list of chats that
    /// has no groups (the stopped chats the list leaves out, Older chats).
    public static func newestFirst(_ sessions: [SessionSummary], at times: [String: Date] = [:]) -> [SessionSummary] {
        // Typed steps: the one-expression form made Xcode's Swift 6.2 give up type-checking under load (gates of 2026-12-12).
        let keyed: [(session: SessionSummary, time: Date)] = sessions.map { ($0, times[$0.id] ?? $0.updatedAt) }
        let ordered = keyed.sorted { lhs, rhs in
            if lhs.time != rhs.time { return lhs.time > rhs.time }
            return lhs.session.id < rhs.session.id
        }
        return ordered.map(\.session)
    }

    private struct SortKey {
        let session: SessionSummary
        let group: Int
        let time: Date
        let title: String

        init(session: SessionSummary, sortedAt: [String: Date]) {
            self.session = session
            group = SessionBadge(session: session).listGroup
            time = sortedAt[session.id] ?? session.updatedAt
            title = session.displayTitle.lowercased()
        }
    }
}

import FardeskModels
import FardeskStore
import Foundation

extension SearchFeed {
    /// The feed of one app model (the real one, or the demo's): a new index in memory that takes the model's chats now
    /// and every time they change (`AppModel.onChatsChange`). The caller keeps the feed; the model does not.
    ///
    /// The index is opened from `open` (tests make it fail); a feed whose index did not open still takes the chats, and
    /// `retry` opens the index and hands them in, so no caller hides a broken search behind `try?` (#534).
    public static func following(
        _ model: AppModel,
        open: @escaping OpenIndex = { try SearchIndex() },
        sleep: Sleep? = nil
    ) -> SearchFeed {
        let feed = SearchFeed(open: open, sleep: sleep)
        model.onChatsChange = { [weak model, weak feed] in
            guard let model, let feed else { return }
            feed.chatsChanged(machines: model.state.machines, browsed: model.browsed)
        }
        feed.chatsChanged(machines: model.state.machines, browsed: model.browsed)
        return feed
    }
}

/// The words a result list says when nothing matched: what was searched and where, never a bare "no results".
public enum SearchWords {
    public static func noMatch(_ query: String, scope: SearchScope, computer: String? = nil) -> String {
        let words = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard scope.machine != nil else {
            return "No chat matches \"\(words)\". Searched: the names, titles, folders and summaries of the chats on this "
                + "phone, stopped ones within the last 30 days."
        }
        return "No older chat matches \"\(words)\". Searched: the names, titles, folders and summaries of the older chats "
            + "of \(computer ?? "this computer") on this phone."
    }

    /// The line under a list that shows only the best hits: how many more chats matched, and how to find them. Nil
    /// when nothing was left out.
    public static func more(_ count: Int, locale: Locale = .current) -> String? {
        guard count > 0 else { return nil }
        return "and \(count.formatted(.number.locale(locale))) more: type more to narrow"
    }

    /// The one line of a list whose search failed or whose index could not be refreshed (`SearchStanding.needsRetry`);
    /// the reason is in the log, never on the screen.
    public static let outOfDate = "Search could not be updated. What it shows may be incomplete."

    /// The prompt in the field.
    public static let prompt = "Search chats"

    /// What a list shows instead of a search field while the index could not be opened (#534): what is wrong, in one
    /// plain sentence, and never a field that ignores typing. The chats below it stay as they were.
    public static let unavailable = "Search is not available: the index it reads could not be opened. Your chats are still here."
}

extension SearchResult {
    /// The hits among `ids` (one computer's older chats), in the result's order.
    public func hits(among ids: Set<String>) -> [SearchHit] {
        hits.filter { ids.contains($0.chat.sessionID) }
    }
}

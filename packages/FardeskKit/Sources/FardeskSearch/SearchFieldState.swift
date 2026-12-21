/// What one list's search field is right now (#534): a list that has not made its field yet, a field that searches, or
/// an index that could not be opened. The last one is shown as what it is, with a retry, never as a field that swallows
/// typing; the list itself keeps browsing either way.
@MainActor
public enum SearchFieldState {
    /// The first frame, before the list made its field: no field and no message, so a normal appearance never flashes
    /// a fault.
    case starting
    case ready(ChatSearch)
    /// The index could not be opened: the list shows `SearchWords.unavailable` and a retry.
    case unavailable

    /// The field of one list, from the app's feed (nil before the app hands one over) and the field the list made. An
    /// index that did not open is said; a field not made yet is not, since that is every first frame, and a list whose
    /// index opened shows a field only once it made one (never one that ignores typing).
    public static func of(_ feed: SearchFeed?, _ search: ChatSearch?) -> SearchFieldState {
        guard let feed else { return .starting }
        guard feed.index != nil else { return .unavailable }
        return search.map(SearchFieldState.ready) ?? .starting
    }

    /// The field a list searches with; nil in the two states without one.
    public var search: ChatSearch? {
        if case .ready(let search) = self { search } else { nil }
    }

    /// True before a list has made its field: every first frame, so a list says nothing in it.
    public var isStarting: Bool { if case .starting = self { true } else { false } }

    /// True while the index could not be opened: the one state that shows the explanation and the retry.
    public var isUnavailable: Bool { if case .unavailable = self { true } else { false } }
}

/// A search was asked of a feed whose index could not be opened (#534). A field keeps it as its failure and the list
/// says so, so a broken search is never read as "nothing matched".
public struct SearchUnavailable: Error, CustomStringConvertible {
    public init() {}

    public var description: String { "the search index did not open" }
}

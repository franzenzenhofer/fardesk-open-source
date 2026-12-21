import FardeskStore

extension SearchFeed {
    /// What Fix it does for the chat search (#557): its check reads this feed's index and last sync, its direct step is
    /// `retry` (#534). The real model and the demo's alike; the feed is held weakly, so the model never keeps it alive.
    public func repairer() -> SearchRepairer {
        SearchRepairer(
            rebuild: { [weak self] in await self?.retry() ?? false },
            check: { [weak self] in self?.verdict() ?? .blocked(SearchWords.repairGone) }
        )
    }

    /// The state of the search as the repair checks it: an index that did not open, a sync that failed, or working.
    func verdict() -> RepairVerdict {
        if let reason = indexFailure { return .blocked("the search index could not be opened (\(reason))") }
        if let reason = failure { return .blocked("the last update of the search index failed (\(reason))") }
        return .works("Search is open and up to date.")
    }
}

extension SearchWords {
    /// The repair's check when the list's search is gone (the model on screen changed).
    static let repairGone = "the search of this screen is gone"
}

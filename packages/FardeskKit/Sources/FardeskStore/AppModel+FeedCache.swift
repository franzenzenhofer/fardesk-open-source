import FardeskModels
import Foundation

/// Feeds on disk: opening a session shows the last rows at once and refreshes in the background.
extension AppModel {
    /// How long a changed feed waits before it is written, so a burst of rows is one write.
    static let feedSaveDelay: Duration = .seconds(2)

    /// One activity row from a live stream. It touches only the session's feed, never `state`: the session list,
    /// the machine sections and the other sessions are not woken. An identical row does nothing at all.
    func applyActivity(_ activity: Activity, sessionID: String, from machineID: UUID) {
        let ref = SessionRef(machineID: machineID, sessionID: sessionID)
        do {
            _ = try state.machine(id: machineID)
        } catch {
            return raiseFailure(error, machineID: machineID, action: "update the chats")
        }
        if let resolved = PushWithdrawal.requestID(resolvedBy: activity) { onRequestResolved?(resolved) }
        guard feeds.upsert(activity, for: ref) else { return }
        feeds.box(for: ref).noteStreamed(at: Date())
        scheduleFeedSave(ref)
        reconcileOutbox(ref)
        rowsArrived(for: ref)
        onFeedChange?(ref, feeds.feed(for: ref))
        trimStreamedFeeds()
    }

    /// Drops the rows of the never opened chats beyond the limit, after handing what is not on disk yet to the writer.
    private func trimStreamedFeeds() {
        let stale = feeds.streamedEvictionCandidates()
        guard !stale.isEmpty else { return }
        for ref in stale where dirtyFeeds.remove(ref) != nil { saveFeed(ref) }
        feeds.evict(stale)
    }

    /// Notes the chat as opened and drops the rows of chats beyond the recent ones from memory, after writing what is
    /// not on disk yet. The pending outbox lives in `outbox`, not in the feed, so it is not touched.
    func trimFeeds(opening ref: SessionRef) {
        feeds.markOpened(ref)
        let stale = feeds.evictionCandidates()
        guard !stale.isEmpty else { return }
        if stale.contains(where: dirtyFeeds.contains) {
            flushFeeds()
            cacheWriter.flushInBackground()
        }
        feeds.evict(stale)
    }

    /// Puts the cached rows of a session on screen, unless it already shows some.
    func restoreCachedFeed(_ ref: SessionRef) async {
        feedCacheReads += 1
        let cache = configuration.cache
        // A file Reload chat is throwing away is not read back (#457).
        let stamp = cacheWriter.feedStamp(machineID: ref.machineID, sessionID: ref.sessionID)
        let askedFor = lifetime(of: ref.machineID)
        let snapshot = await Task.detached { cache.loadFeed(machineID: ref.machineID, sessionID: ref.sessionID) }.value
        // Nor are the rows of a machine forgotten while they were read (#483).
        guard let snapshot, let stamp, stamp == cacheWriter.feedStamp(machineID: ref.machineID, sessionID: ref.sessionID),
              lifetime(of: ref.machineID) == askedFor else { return }
        feeds.restore(snapshot, for: ref)
    }

    /// Folds the newest page into the shown rows and writes the result to the cache soon. `generation` is the chat's
    /// stream count when the read started: when the stream delivered rows since, the page is older than what is shown
    /// and only adds the rows the feed does not hold yet (see `AppModel+Generations.swift`). `load`: what the open screen
    /// makes of it (`FeedLoadRequest`): a chat opened or reloaded, or the newest page read again (back online).
    func refreshFeed(with page: ActivityPage, of ref: SessionRef, readAt generation: Int, as load: FeedLoadRequest = .newest) {
        Breadcrumbs.mark("refresh feed")
        defer { Breadcrumbs.mark("idle") }
        let changed = feedGeneration(ref) == generation
            ? feeds.refresh(with: page, for: ref, as: load) : feeds.fillIn(from: page, for: ref, as: load)
        if changed {
            scheduleFeedSave(ref)
            onFeedChange?(ref, feeds.feed(for: ref))
        }
        reconcileOutbox(ref)
        if !page.items.isEmpty { rowsArrived(for: ref) }
    }

    /// Writes the feed of this session soon (many rows in a row are written once).
    func scheduleFeedSave(_ ref: SessionRef) {
        dirtyFeeds.insert(ref)
        guard feedFlush == nil else { return }
        feedFlush = Task { [weak self] in
            try? await Task.sleep(for: Self.feedSaveDelay)
            guard !Task.isCancelled else { return }
            self?.flushFeeds()
        }
    }

    /// Writes every changed feed now. A feed that cannot be cached is not an error the user can fix.
    func flushFeeds() {
        Breadcrumbs.mark("flush feeds")
        defer { Breadcrumbs.mark("idle") }
        feedFlush?.cancel()
        feedFlush = nil
        let dirty = dirtyFeeds
        dirtyFeeds = []
        dirty.forEach(saveFeed)
    }

    /// Hands a chat's rows to the writer. Rows only the stream brought are added to the cached file, not put in its place.
    private func saveFeed(_ ref: SessionRef) {
        let snapshot = feeds.feed(for: ref).snapshot()
        guard !snapshot.activities.isEmpty else { return }
        if feeds.showsHistory(ref) {
            cacheWriter.saveFeed(snapshot, machineID: ref.machineID, sessionID: ref.sessionID)
        } else {
            cacheWriter.addRows(snapshot, machineID: ref.machineID, sessionID: ref.sessionID)
        }
    }
}

import FardeskModels
import FardeskStore
import Foundation
import Observation
import os

/// Keeps the one index of the app current with the chats on the phone, without working on every change: the first
/// change is synced at once, and while a sync runs or for `gap` after it the newest chats wait and go in as one. A sync
/// runs on the index actor, off the main thread. When it changed rows, every search field made here searches again.
///
/// The index itself can fail to open (#534). The feed is there all the same: it keeps the chats handed in, says why
/// (`indexFailure`), and `retry` opens the index again and hands them in, so a field made from it searches the same
/// words in the same session once search works.
@MainActor
@Observable
public final class SearchFeed {
    public typealias Sync = @Sendable (_ machines: [MachineState], _ browsed: [SessionRef: SessionSummary]) async throws -> Int
    public typealias Sleep = @Sendable (_ seconds: TimeInterval) async -> Void
    public typealias OpenIndex = @MainActor @Sendable () throws -> SearchIndex

    /// The least time between two syncs.
    public static let gap: TimeInterval = 0.5
    private static let log = Logger(subsystem: "fardesk.search", category: "index")

    /// The index the fields made here search, nil while it could not be opened (#534); `indexFailure` says why.
    public private(set) var index: SearchIndex?
    /// Why opening the index failed, nil while it is open. Not the same as `failure` (a sync that failed): an index that
    /// did not open holds no chats at all, so a list says that instead of showing a field that swallows typing.
    public private(set) var indexFailure: String?

    private let openIndex: OpenIndex
    private let sync: Sync?
    private let sleep: Sleep
    @ObservationIgnored private var pending: (machines: [MachineState], browsed: [SessionRef: SessionSummary])?
    /// The chats handed in last, so an index opened again gets them at once.
    @ObservationIgnored private var last: (machines: [MachineState], browsed: [SessionRef: SessionSummary])?
    @ObservationIgnored private var running: Task<Void, Never>?
    @ObservationIgnored private var searches: [WeakSearch] = []
    /// How many syncs changed the index (tests and diagnostics).
    public private(set) var changes = 0
    /// Why the last sync failed, nil once one worked (#348). The index stays as it was before that sync (its write is one
    /// transaction), so it may still list chats that are gone; a search view can say so. The next change syncs again.
    public private(set) var failure: String?

    /// `open`, `sync` and `sleep` are injected for tests; the app opens the real index and uses a real clock.
    public init(open: @escaping OpenIndex, sync: Sync? = nil, sleep: Sleep? = nil) {
        openIndex = open
        self.sync = sync
        self.sleep = sleep ?? { seconds in try? await Task.sleep(for: .seconds(seconds)) }
        reopen()
    }

    /// A feed over an index that is already open; `retry` hands back that same index.
    public convenience init(index: SearchIndex, sync: Sync? = nil, sleep: Sleep? = nil) {
        self.init(open: { index }, sync: sync, sleep: sleep)
    }

    /// Opens the index again after it failed (#534) and hands in the chats the feed had last, so a list typed into while
    /// there was no index searches them again. True when search works now; a failure replaces the reason.
    @discardableResult
    public func retry() async -> Bool {
        reopen()
        guard index != nil else { return false }
        if let last {
            chatsChanged(machines: last.machines, browsed: last.browsed)
            await settle()
        }
        for weak in searches { weak.search?.indexRestored() }
        return true
    }

    /// A search field over this index: the main list's (`.everything`) or one computer's Older chats. The field reads
    /// the index the feed has at each search, so an index opened again needs no field made anew.
    public func makeSearch(scope: SearchScope = .everything) -> ChatSearch {
        let search = ChatSearch(search: { [weak self] query, now in
            guard let index = await self?.index else { throw SearchUnavailable() }
            return try await index.search(query, now: now, scope: scope)
        })
        search.indexRefreshed(failed: failure != nil)
        searches = searches.filter { $0.search != nil } + [WeakSearch(search: search)]
        return search
    }

    /// The chats on the phone changed: cheap to call on every change, the work is coalesced.
    public func chatsChanged(machines: [MachineState], browsed: [SessionRef: SessionSummary]) {
        last = (machines, browsed)
        pending = (machines, browsed)
        guard running == nil else { return }
        running = Task { await drain() }
    }

    /// Waits until the chats handed in so far are in the index (tests).
    public func settle() async {
        while let running { await running.value }
    }

    private func drain() async {
        while let next = pending {
            pending = nil
            // No index: nothing to write into, and the chats wait in `last` for the retry.
            guard index != nil else { continue }
            let changed = await syncChanged(next.machines, next.browsed)
            for weak in searches { weak.search?.indexRefreshed(failed: failure != nil) }
            if changed {
                changes += 1
                for weak in searches { weak.search?.indexChanged() }
            }
            await sleep(Self.gap)
        }
        running = nil
    }

    /// True when the sync changed rows. A failed sync is logged and kept in `failure`, never counted as "nothing
    /// changed" in silence; the index diffs against what it last wrote, so the next change retries the whole difference.
    private func syncChanged(_ machines: [MachineState], _ browsed: [SessionRef: SessionSummary]) async -> Bool {
        do {
            let changed = try await syncRows(machines, browsed)
            failure = nil
            return changed > 0
        } catch {
            let reason = String(describing: error)
            Self.log.error("search index sync failed: \(reason, privacy: .public)")
            failure = reason
            return false
        }
    }

    private func syncRows(_ machines: [MachineState], _ browsed: [SessionRef: SessionSummary]) async throws -> Int {
        guard let sync else { return try await syncIndex(machines, browsed) }
        return try await sync(machines, browsed)
    }

    private func syncIndex(_ machines: [MachineState], _ browsed: [SessionRef: SessionSummary]) async throws -> Int {
        guard let index else { throw SearchUnavailable() }
        return try await index.sync(machines: machines, browsed: browsed)
    }

    /// Opens the index; a failure leaves the feed without one and says why, and `retry` tries again.
    private func reopen() {
        do {
            index = try openIndex()
            indexFailure = nil
        } catch {
            let reason = String(describing: error)
            Self.log.error("search index did not open: \(reason, privacy: .public)")
            index = nil
            indexFailure = reason
        }
    }
}

private struct WeakSearch {
    weak var search: ChatSearch?
}

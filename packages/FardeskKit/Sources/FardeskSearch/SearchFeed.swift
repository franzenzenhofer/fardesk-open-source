import FardeskModels
import FardeskStore
import Foundation
import Observation
import os

/// Keeps the one index of the app current with the chats on the phone, without working on every change: the first
/// change is synced at once, and while a sync runs or for `gap` after it the newest chats wait and go in as one. A sync
/// runs on the index actor, off the main thread. When it changed rows, every search field made here searches again.
@MainActor
@Observable
public final class SearchFeed {
    public typealias Sync = @Sendable (_ machines: [MachineState], _ browsed: [SessionRef: SessionSummary]) async throws -> Int
    public typealias Sleep = @Sendable (_ seconds: TimeInterval) async -> Void

    /// The least time between two syncs.
    public static let gap: TimeInterval = 0.5
    private static let log = Logger(subsystem: "fardesk.search", category: "index")

    public let index: SearchIndex
    private let sync: Sync
    private let sleep: Sleep
    @ObservationIgnored private var pending: (machines: [MachineState], browsed: [SessionRef: SessionSummary])?
    @ObservationIgnored private var running: Task<Void, Never>?
    @ObservationIgnored private var searches: [WeakSearch] = []
    /// How many syncs changed the index (tests and diagnostics).
    public private(set) var changes = 0
    /// Why the last sync failed, nil once one worked (#348). The index stays as it was before that sync (its write is one
    /// transaction), so it may still list chats that are gone; a search view can say so. The next change syncs again.
    public private(set) var failure: String?

    /// `sync` and `sleep` are injected for tests; the app uses the index and a real clock.
    public init(index: SearchIndex, sync: Sync? = nil, sleep: Sleep? = nil) {
        self.index = index
        self.sync = sync ?? { machines, browsed in try await index.sync(machines: machines, browsed: browsed) }
        self.sleep = sleep ?? { seconds in try? await Task.sleep(for: .seconds(seconds)) }
    }

    /// A search field over this index: the main list's (`.everything`) or one computer's Older chats.
    public func makeSearch(scope: SearchScope = .everything) -> ChatSearch {
        let search = ChatSearch(index: index, scope: scope)
        searches = searches.filter { $0.search != nil } + [WeakSearch(search: search)]
        return search
    }

    /// The chats on the phone changed: cheap to call on every change, the work is coalesced.
    public func chatsChanged(machines: [MachineState], browsed: [SessionRef: SessionSummary]) {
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
            if await syncChanged(next.machines, next.browsed) {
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
            let changed = try await sync(machines, browsed)
            failure = nil
            return changed > 0
        } catch {
            let reason = String(describing: error)
            Self.log.error("search index sync failed: \(reason, privacy: .public)")
            failure = reason
            return false
        }
    }
}

private struct WeakSearch {
    weak var search: ChatSearch?
}

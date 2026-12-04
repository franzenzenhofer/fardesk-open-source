import FardeskModels
import FardeskStore
import Foundation
import Observation

/// What a search field reads: the words typed, and the result of the last finished search. Keys follow
/// `SearchSchedule`; each search is a task on the index actor (off the main thread), and a newer one cancels it.
@MainActor
@Observable
public final class ChatSearch {
    public typealias Search = @Sendable (_ query: String, _ now: Date) async throws -> SearchResult
    public typealias Sleep = @Sendable (_ seconds: TimeInterval) async throws -> Void

    /// The words in the field now.
    public private(set) var query = ""
    /// The last finished search; it can be for older words while a newer search runs.
    public private(set) var result: SearchResult?

    /// Whether `result` answers the words in the field now: only then may a view say "no results".
    public var isCurrent: Bool { result?.query == query }

    private let index: SearchIndex?
    private let search: Search
    private let sleep: Sleep
    private let now: @Sendable () -> Date
    private var schedule = SearchSchedule()
    private var running: Task<Void, Never>?
    private var timer: Task<Void, Never>?

    public convenience init(index: SearchIndex, scope: SearchScope = .everything) {
        self.init(index: index, search: { query, now in try await index.search(query, now: now, scope: scope) })
    }

    /// `search`, `sleep` and `now` are injected for tests; the app uses the defaults. The real sleep is written in the
    /// body, never as a default argument: Swift 6.2.4 (Xcode 26.3) miscompiles an async closure literal that awaits
    /// Task.sleep in a default argument in debug builds, and its caller aborts with "freed pointer was not the last
    /// allocation" (with code coverage on, the search tests crashed here every run). A test guards the rule.
    public init(
        index: SearchIndex? = nil,
        search: @escaping Search,
        sleep: Sleep? = nil,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.index = index
        self.search = search
        self.sleep = sleep ?? { try await Task.sleep(for: .seconds($0)) }
        self.now = now
    }

    /// A key was typed (or the field cleared).
    public func type(_ text: String) {
        query = text
        let at = now()
        switch schedule.typed(text, at: at) {
        case .clear:
            running?.cancel()
            timer?.cancel()
            result = nil
        case .runNow:
            run()
        case .keepWaiting:
            break
        case .wait(let until):
            let (sleep, delay) = (self.sleep, until.timeIntervalSince(at))
            timer = Task { [weak self] in
                guard (try? await sleep(delay)) != nil, !Task.isCancelled else { return }
                self?.schedule.timerFired()
                self?.run()
            }
        }
    }

    /// The chats on the phone changed: the index takes them (off the main thread) and a shown result is searched
    /// again, so it never shows a chat in its old state.
    public func chatsChanged(machines: [MachineState], browsed: [SessionRef: SessionSummary]) async {
        guard let index else { return }
        let changed = (try? await index.sync(machines: machines, browsed: browsed)) ?? 0
        if changed > 0 { indexChanged() }
    }

    /// The index changed (`SearchFeed`): a shown result is searched again, so it never shows a chat in its old state.
    public func indexChanged() {
        if result != nil, !query.isEmpty { run() }
    }

    /// Waits until the timer and the running search are done (tests, and a view that must wait).
    public func settle() async {
        await timer?.value
        await running?.value
    }

    private func run() {
        running?.cancel()
        let (search, words, at) = (self.search, query, now())
        running = Task { [weak self] in
            guard let found = try? await search(words, at), !Task.isCancelled else { return }
            self?.result = found
            self?.schedule.showedResult()
        }
    }
}

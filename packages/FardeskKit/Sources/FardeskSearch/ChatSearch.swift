import FardeskModels
import FardeskStore
import Foundation
import Observation
import os

/// What a search field reads: the words typed, and the result of the last finished search. Keys follow
/// `SearchSchedule`; each search is a task on the index actor (off the main thread), and a newer one cancels it.
@MainActor
@Observable
public final class ChatSearch {
    public typealias Search = @Sendable (_ query: String, _ now: Date) async throws -> SearchResult
    public typealias Sleep = SearchSleep

    /// The words in the field now.
    public private(set) var query = ""
    /// The last finished search; it can be for older words while a newer search runs.
    public private(set) var result: SearchResult?

    /// Why the last search failed, nil once one worked (#348): the field keeps the older result, and a view can say
    /// that it is not an answer to the words typed.
    public private(set) var failure: String?

    /// Whether `result` answers the words in the field now: only then may a view say "no results".
    public var isCurrent: Bool { result?.query == query }

    private static let log = Logger(subsystem: "fardesk.search", category: "search")
    private let search: Search
    private let runner: SearchRunner
    /// A search runs whose result is not shown yet.
    private var searching = false

    public convenience init(index: SearchIndex, scope: SearchScope = .everything) {
        self.init(search: { query, now in try await index.search(query, now: now, scope: scope) })
    }

    /// `search`, `sleep` and `now` are injected for tests; the app uses the defaults. The real sleep is written in the
    /// body, never as a default argument: Swift 6.2.4 (Xcode 26.3) miscompiles an async closure literal that awaits
    /// Task.sleep in a default argument in debug builds, and its caller aborts with "freed pointer was not the last
    /// allocation" (with code coverage on, the search tests crashed here every run). A test guards the rule.
    public init(
        search: @escaping Search,
        sleep: Sleep? = nil,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.search = search
        runner = SearchRunner(sleep: sleep, now: now)
    }

    /// A key was typed (or the field cleared).
    public func type(_ text: String) {
        query = text
        if !runner.typed(text, search: { [weak self] in self?.run() }) {
            result = nil
            searching = false
        }
    }

    /// The index changed (`SearchFeed`): a shown result is searched again, so it never shows a chat in its old state.
    /// So is a running search (SKM-25): it may have read the index before the change and would show the old state.
    public func indexChanged() {
        if result != nil || searching, !query.isEmpty { run() }
    }

    /// The index is open again after it was not (#534): the words typed while search was unavailable search at once,
    /// and the failure the field showed is gone. One list keeps one field, so this is one observer of one index.
    public func indexRestored() {
        failure = nil
        guard !query.isEmpty else { return }
        run()
    }

    /// What the phone's own search can tell the Coordinator about the words in the field (#544): the count only while
    /// the shown result answers exactly these words in this scope, and never after a search failed or an index was
    /// missing. `count` reads the number this list showed, from the result that answered the words.
    public func outcome(_ count: (SearchResult) -> Int) -> SearchFound {
        guard failure == nil, let result, result.query == query else { return .unknown }
        return .answered(count(result))
    }

    /// Waits until the timer and the running search are done (tests, and a view that must wait).
    public func settle() async {
        await runner.settle()
    }

    private func run() {
        let (search, words, at) = (self.search, query, runner.now())
        searching = true
        runner.run { [weak self] in
            do {
                let found = try await search(words, at)
                guard !Task.isCancelled else { return }
                self?.searching = false
                self?.result = found
                self?.failure = nil
                self?.runner.showedResult()
            } catch {
                // A newer search cancelled this one: that is no failure.
                guard !Task.isCancelled, !(error is CancellationError) else { return }
                self?.searching = false
                self?.fail(error)
            }
        }
    }

    private func fail(_ error: any Error) {
        let reason = String(describing: error)
        Self.log.error("search failed: \(reason, privacy: .public)")
        failure = reason
    }
}

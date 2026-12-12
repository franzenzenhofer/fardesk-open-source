import Foundation

/// The wait of a search field's timer; tests pass their own.
public typealias SearchSleep = @Sendable (_ seconds: TimeInterval) async throws -> Void

/// The timing of one search field by `SearchSchedule` (#384), for `ChatSearch` and `FolderFinder`: the first search runs
/// at once, later ones after the one timer; a newer search cancels the one still running.
@MainActor
final class SearchRunner {
    let now: @Sendable () -> Date
    private let sleep: SearchSleep
    private var schedule = SearchSchedule()
    private var timer: Task<Void, Never>?
    private var running: Task<Void, Never>?

    /// The real sleep is a named function, not a closure literal in a default argument (why: `ChatSearch.init`).
    init(sleep: SearchSleep?, now: @escaping @Sendable () -> Date) {
        self.sleep = sleep ?? Self.realSleep
        self.now = now
    }

    nonisolated private static func realSleep(_ seconds: TimeInterval) async throws {
        try await Task.sleep(for: .seconds(seconds))
    }

    /// Text was typed: `search` runs now, when the timer fires, or with the timer that already waits. False when the
    /// field is empty: the timer and the running search are stopped, and the caller drops what it shows.
    func typed(_ text: String, search: @escaping @MainActor () -> Void) -> Bool {
        let at = now()
        switch schedule.typed(text, at: at) {
        case .clear:
            stop()
            return false
        case .runNow:
            search()
        case .keepWaiting:
            break
        case .wait(let until):
            startTimer(after: until.timeIntervalSince(at), search)
        }
        return true
    }

    /// Runs one search and cancels the one before it; `work` checks `Task.isCancelled` before it shows anything.
    func run(_ work: @escaping @MainActor () async -> Void) {
        running?.cancel()
        running = Task { await work() }
    }

    /// A search finished and its result is shown: the next words wait for the timer.
    func showedResult() {
        schedule.showedResult()
    }

    func stop() {
        running?.cancel()
        timer?.cancel()
    }

    /// Waits until the timer and the running search are done.
    func settle() async {
        await timer?.value
        await running?.value
    }

    private func startTimer(after delay: TimeInterval, _ search: @escaping @MainActor () -> Void) {
        let sleep = self.sleep
        timer = Task { [weak self] in
            guard (try? await sleep(delay)) != nil, !Task.isCancelled, let self else { return }
            schedule.timerFired()
            search()
        }
    }
}

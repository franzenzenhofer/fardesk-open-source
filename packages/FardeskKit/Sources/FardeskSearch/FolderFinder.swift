import FardeskModels
import FardeskStore
import Foundation
import Observation

/// "Find a folder" of the New chat sheet for one computer (#214): the text in the field, the computer's last answer and
/// the folders reached by a tap. Searches follow `SearchSchedule`: the first at once, then one timer of 0.1 s; a newer
/// search cancels the older one, and the last list stays on screen until the newer answer is there.
@MainActor
@Observable
public final class FolderFinder {
    /// One question to the computer; nil when it did not answer.
    public typealias Search = @Sendable (_ query: String, _ limit: Int) async -> FolderSearch?
    public typealias Sleep = @Sendable (_ seconds: TimeInterval) async throws -> Void

    /// At most this many folders in the list.
    public nonisolated static let limit = 8

    public private(set) var text = ""
    /// The last answer; it can be for an older text while a newer search runs.
    public private(set) var answer: FolderAnswer?
    /// The text the computer did not answer.
    private(set) var unanswered: String?
    /// The folders reached by a tap, by `FolderPath.key`: they are there, and the path the computer wrote is known.
    private(set) var known: [String: String] = [:]

    /// The timing rule, its one timer, and the question that runs now.
    private var schedule = SearchSchedule()
    private var timer: Task<Void, Never>?
    private var running: Task<Void, Never>?
    private let search: Search
    private let sleep: Sleep
    private let now: @Sendable () -> Date

    /// `sleep` and `now` are injected for tests; the app uses the defaults. The real sleep is in the body, never a
    /// default argument (why: `ChatSearch.init`).
    public init(
        search: @escaping Search,
        sleep: Sleep? = nil,
        now: @escaping @Sendable () -> Date = { Date() }
    ) {
        self.search = search
        self.sleep = sleep ?? { try await Task.sleep(for: .seconds($0)) }
        self.now = now
    }

    /// What the finder shows now, with the computer's start list.
    public func list(start: [RecentFolder], machine: String) -> FolderFinderList {
        FolderFinderList(text: text, start: start, answer: answer, failed: unanswered == text, known: known, machine: machine, limit: Self.limit)
    }

    /// A key was typed, or the field cleared.
    public func type(_ newText: String) {
        text = newText
        let at = now()
        let step = schedule.typed(newText, at: at)
        if step == .clear { return stop() }
        if step == .runNow { return ask() }
        if case .wait(let until) = step { ask(after: until.timeIntervalSince(at)) }
    }

    /// A tap on a listed folder. The row chooses it: its path is returned and the field stays as it is. The arrow walks
    /// down into it and chooses nothing (nil).
    public func tap(_ part: FolderRowPart, on row: FolderRow) -> String? {
        switch part {
        case .row:
            return row.path
        case .arrow:
            walkDown(into: row)
            return nil
        }
    }

    /// The arrow of a listed folder: its path goes into the field and its folders are listed.
    public func walkDown(into row: FolderRow) {
        known[FolderPath.key(row.path)] = row.path
        type(FolderPath.walkingDown(into: row.path))
    }

    /// Waits until the timer and the running search are done (tests).
    public func settle() async {
        await timer?.value
        await running?.value
    }

    private func stop() {
        timer?.cancel()
        running?.cancel()
        answer = nil
        unanswered = nil
    }

    /// The one timer of the schedule: when it fires, the newest text is asked.
    private func ask(after delay: TimeInterval) {
        let sleep = self.sleep
        timer = Task { [weak self] in
            guard (try? await sleep(delay)) != nil, !Task.isCancelled, let self else { return }
            schedule.timerFired()
            ask()
        }
    }

    private func ask() {
        running?.cancel()
        let (asked, search, known) = (text, search, Set(known.keys))
        running = Task { [weak self] in
            let found = await Self.lookUp(asked, search: search, known: known)
            guard !Task.isCancelled, let self else { return }
            guard let found else {
                unanswered = asked
                return
            }
            answer = found
            unanswered = nil
            schedule.showedResult()
        }
    }

    /// The folders for `text`; for a folder that lists nothing, also whether it is there (`FolderAnswer.check`).
    nonisolated static func lookUp(_ text: String, search: Search, known: Set<String>) async -> FolderAnswer? {
        guard let found = await search(text.trimmingCharacters(in: .whitespaces), limit) else { return nil }
        guard let shown = FolderAnswer.check(for: text, folders: found.folders, known: known) else {
            return FolderAnswer(text: text, folders: found.folders)
        }
        guard let parent = await search(shown, FolderAnswer.checkLimit) else { return nil }
        return FolderAnswer(text: text, folders: [], exists: parent.folders.contains { FolderPath.same($0.path, shown) })
    }
}

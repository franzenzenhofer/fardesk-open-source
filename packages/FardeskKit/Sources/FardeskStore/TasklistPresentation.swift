import FardeskModels

/// What the tasklist bar of a chat says (feature "tasklist"): "Tasks 3 of 7" is completed of total, the current line is
/// the item in progress (its present-tense form when Claude gave one). Nil when the chat has no tasks.
public struct TasklistPresentation: Sendable, Hashable {
    public let title: String
    /// The item being worked on; nil when none is in progress.
    public let current: String?
    public let items: [SessionTask]

    public init?(session: SessionSummary) {
        guard let tasks = session.tasks, !tasks.isEmpty else { return nil }
        let done = tasks.filter { $0.status == .completed }.count
        title = "Tasks \(done) of \(tasks.count)"
        let active = tasks.first { $0.status == .inProgress }
        current = active.map { $0.activeForm ?? $0.subject }
        items = tasks
    }

    /// A group of the sheet: "Now" (in progress), "Open" (not started or a state this app does not know), "Done".
    public struct Section: Sendable, Hashable, Identifiable {
        public enum Kind: String, Sendable { case now = "Now", open = "Open", done = "Done" }
        public let kind: Kind
        public let tasks: [SessionTask]
        public var id: Kind { kind }
        public var title: String { kind.rawValue }
    }

    /// The sheet's sections in order Now, Open, Done; a section without tasks is left out, each keeps the chat's order.
    public var sections: [Section] {
        let groups: [(Section.Kind, (SessionTask) -> Bool)] = [
            (.now, { $0.status == .inProgress }),
            (.open, { $0.status != .inProgress && $0.status != .completed }),
            (.done, { $0.status == .completed }),
        ]
        return groups.compactMap { kind, belongs in
            let tasks = items.filter(belongs)
            return tasks.isEmpty ? nil : Section(kind: kind, tasks: tasks)
        }
    }

    /// The collapsed bar in one line: "Tasks 3 of 7 · Running the tests".
    public var barText: String {
        current.map { "\(title)\(TextSeparator.dot)\($0)" } ?? title
    }
}

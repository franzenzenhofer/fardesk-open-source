import FardeskModels
import Foundation

/// A long chat for the scroll tests (Debug launch argument `-FardeskLongChat <rows>`): the demo's chats are short, so scroll
/// bugs never show in them. The rows come out as JSON in the shape of `world.json` and go through the same decoder.
enum DemoLongChat {
    static let sessionPrefix = "2222"
    static let startMarker = "Long chat start marker"
    static let endMarker = "Long chat end marker"
    /// Gap between two generated rows, so timestamps strictly increase.
    static let spacing: TimeInterval = 20
    private static let longAnswerEvery = 7
    /// Every so many answers one with what the row measurer must get right: a table, inline code, bold, a fenced
    /// block, emoji and a long web address (the measured-rows tests scroll through them).
    private static let richAnswerEvery = 5
    private static let toolEvery = 11

    enum Kind: Equatable {
        case owner, answer, tool
    }

    /// The `count` rows that sit in front of a chat whose first row is dated `newest`, oldest first.
    static func activities(count: Int, before newest: Date) throws -> [Activity] {
        try (0..<max(count, 0)).map { index in
            let when = newest.addingTimeInterval(-spacing * Double(count - index))
            return try DemoJSON.decode(from: raw(index: index, count: count, at: DemoJSON.iso(when)))
        }
    }

    /// The time of a row, read through the wire decoder (the models have no common accessor).
    static func timestamp(of row: Activity) throws -> Date {
        struct Stamp: Decodable { let ts: Date }
        return try DemoJSON.decode(Stamp.self, from: DemoJSON.dictionary(row)).ts
    }

    static func kind(index: Int, count: Int) -> Kind {
        if index == 0 { return .owner }
        if index == 1 || index == count - 1 { return .answer }
        if index % toolEvery == toolEvery - 1 { return .tool }
        return index.isMultiple(of: 2) ? .owner : .answer
    }

    private static func raw(index: Int, count: Int, at ts: String) -> [String: Any] {
        let id = String(format: "long-%04d", index + 1)
        switch kind(index: index, count: count) {
        case .tool:
            return ["kind": "tool", "id": id, "tool": "Read", "title": "Looked through \(index) files", "status": "ok",
                    "hasDetail": false, "durationMs": NSNull(), "ts": ts]
        case .owner:
            return ["kind": "user", "id": id, "text": ownerText(index), "ts": ts]
        case .answer:
            return ["kind": "assistant", "id": id, "text": answerText(index, count: count), "ts": ts]
        }
    }

    /// One line, every third owner message three lines, every tenth one with an emoji and a long web address.
    private static func ownerText(_ index: Int) -> String {
        if index.isMultiple(of: 10) {
            return "Question \(index): is https://example.com/reports/\(index)/totals-for-every-page-of-the-sample-set.html right? 👍"
        }
        guard index.isMultiple(of: 6) else { return "Question \(index): does the parser keep the page order?" }
        return "Question \(index): please check the totals.\nThen run the sample set again.\nTell me what changed."
    }

    private static func answerText(_ index: Int, count: Int) -> String {
        if index == 1 { return startMarker }
        if index == count - 1 { return endMarker }
        let answer = index / 2 + 1
        if answer.isMultiple(of: longAnswerEvery) { return longMarkdown(index) }
        if answer.isMultiple(of: richAnswerEvery) { return richMarkdown(index) }
        return "Answer \(index): yes, the order is kept."
    }

    /// A heading, a table with code, bold and emoji in its cells, a fenced block and a long web address.
    private static func richMarkdown(_ index: Int) -> String {
        [
            "# Totals of answer \(index)",
            "The parser kept the **page order** and the `totals` field 🎉 on every page.",
            "| File | Pages | Total |\n|---|---|---|\n| `report-\(index).pdf` | 12 | **1,204.50** |\n| notes 📄 | 3 | 88.00 |",
            "```swift\nlet total = pages.map(\\.total).reduce(0, +)\nprint(total)\n```",
            "### Where to read it",
            "The full report is at https://example.com/reports/\(index)/a-very-long-path-without-any-break/totals-and-pages.html for the details.",
        ].joined(separator: "\n\n")
    }

    /// About 25 lines with a heading and a list, like a real long answer.
    private static func longMarkdown(_ index: Int) -> String {
        let items = (1...8).map { "- Step \($0) of answer \(index): the parser reads the page and keeps its order." }
        let paragraphs = (1...4).map { "Paragraph \($0) of answer \(index) explains what the parser does with the totals on each page." }
        return (["## Report \(index)", ""] + items + [""] + paragraphs.flatMap { [$0, ""] }).joined(separator: "\n")
    }
}

extension DemoFixture {
    /// The fixture with `rows` extra rows in front of the "your turn" chat; unchanged for 0.
    func withLongChat(rows: Int) throws -> DemoFixture {
        guard rows > 0 else { return self }
        var changed = sessions
        for index in changed.indices where changed[index].summary.id.hasPrefix(DemoLongChat.sessionPrefix) {
            guard let first = changed[index].activities.first else { continue }
            let extra = try DemoLongChat.activities(count: rows, before: DemoLongChat.timestamp(of: first))
            changed[index].activities = extra + changed[index].activities
        }
        return DemoFixture(machines: machines, sessions: changed, notes: notes)
    }
}

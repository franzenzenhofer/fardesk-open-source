import FardeskSearch
import FardeskStore
import Foundation

/// Invented chats for the search tests.
enum SearchSample {
    static let now = Date(timeIntervalSince1970: 1_800_000_000)
    static let machine = UUID(uuidString: "00000000-0000-0000-0000-0000000000A1")!

    static func chat(
        _ id: String, name: String = "", title: String = "", folder: String = "", summary: String = "",
        computer: String = "Studio", state: SearchState = .yourTurn, hoursAgo: Double = 1
    ) -> SearchDocument {
        SearchDocument(
            chat: SessionRef(machineID: machine, sessionID: id),
            fields: [.name: name, .title: title, .folder: folder, .summary: summary, .computer: computer],
            state: state,
            time: now.addingTimeInterval(-hoursAgo * 3600)
        )
    }

    static func index(_ documents: [SearchDocument]) async throws -> SearchIndex {
        let index = try SearchIndex()
        try await index.sync(documents)
        return index
    }

    static func ids(_ result: SearchResult) -> [String] { result.hits.map(\.chat.sessionID) }

    /// `count` chats with words that repeat across them, like real titles, folders and summaries.
    static func many(_ count: Int) -> [SearchDocument] {
        let topics = ["billing", "invoice", "webhook", "parser", "login", "upload", "search", "widget", "sync", "report"]
        let verbs = ["fix", "add", "refactor", "test", "remove", "speed up", "document", "review"]
        let folders = ["~/dev/app", "~/dev/api", "~/dev/site", "~/work/tools", "~/dev/mobile"]
        let states: [SearchState] = [.needsYou, .working, .yourTurn, .stopped, .stopped, .stopped]
        return (0..<count).map { n in
            let topic = topics[n % topics.count]
            let other = topics[(n / topics.count) % topics.count]
            return chat(
                "chat\(n)",
                name: n % 7 == 0 ? "Café \(topic) \(n)" : "",
                title: "\(verbs[n % verbs.count].capitalized) the \(topic) of the \(other) screen",
                folder: "\(folders[n % folders.count])/\(other)",
                summary: "Claude changed the \(topic) code, ran the tests and wrote a note about \(other) number \(n).",
                computer: n % 2 == 0 ? "Studio" : "Laptop",
                state: states[n % states.count],
                hoursAgo: Double(n % 900)
            )
        }
    }
}

import FardeskModels
import FardeskStore
import Foundation
import GRDB

/// The chat search on the phone: one SQLite FTS5 table (the system library, through GRDB), owned by this actor, so
/// building the index and every query run off the main thread. The index is kept current with `sync` when the chats
/// on the phone change, never when a key is typed, and lives in memory: it is rebuilt from what the app keeps in
/// well under a second, so no file holds chat text and nothing has to be removed on logout, wipe or forgetting.
///
/// Matching is precise on purpose: every word must be found, a word matches from the start of a word, case and
/// accents are folded (`unicode61` with `remove_diacritics 2`), nothing fuzzy.
///
/// A search ranks every match first (which field hit, from the index; state and time, from memory) and marks the found
/// words only in the hits a section shows, so a broad word over thousands of chats costs little more than a narrow one.
public actor SearchIndex {
    /// A stopped chat is found while it ended within this time; live chats always.
    public static let stoppedWithin: TimeInterval = 30 * 24 * 3600

    let database: DatabaseQueue
    private var rowIDs: [SessionRef: Int64] = [:]
    /// Every indexed chat by its row: what the scope and the order read, without asking the table.
    private(set) var documents: [Int64: SearchDocument] = [:]

    public init() throws {
        database = try DatabaseQueue()
        try database.write { db in
            try db.create(virtualTable: "chat", using: FTS5()) { table in
                table.tokenizer = .unicode61(diacritics: .remove)
                table.prefixes = [2, 3]
                for field in SearchField.allCases { table.column(field.column) }
            }
        }
    }

    /// How many chats the index holds.
    public var count: Int { rowIDs.count }

    /// Makes the index hold exactly `incoming`: new and changed chats are written, gone ones removed, unchanged ones
    /// left alone, all in one transaction. Returns how many rows it wrote or removed.
    @discardableResult
    public func sync(_ incoming: [SearchDocument]) throws -> Int {
        let byChat = Dictionary(incoming.map { ($0.chat, $0) }, uniquingKeysWith: { _, last in last })
        let gone = rowIDs.keys.filter { byChat[$0] == nil }
        let changed = byChat.values.filter { document in rowIDs[document.chat].flatMap { documents[$0] } != document }
        guard !gone.isEmpty || !changed.isEmpty else { return 0 }
        let stale = (gone + changed.map(\.chat)).compactMap { rowIDs[$0] }
        let written = try database.write { db in
            for rowID in stale { try db.execute(sql: "DELETE FROM chat WHERE rowid = ?", arguments: [rowID]) }
            return try changed.map { document in (document, try Self.insert(document, into: db)) }
        }
        for rowID in stale { documents[rowID] = nil }
        for chat in gone { rowIDs[chat] = nil }
        for (document, rowID) in written {
            rowIDs[document.chat] = rowID
            documents[rowID] = document
        }
        return gone.count + changed.count
    }

    /// Makes the index hold the chats on the phone (`SearchDocuments`), built here, off the main thread.
    @discardableResult
    public func sync(machines: [MachineState], browsed: [SessionRef: SessionSummary]) throws -> Int {
        try sync(SearchDocuments.on(machines: machines, browsed: browsed))
    }

    /// The chats that match `query` inside `scope`, in sections: live ones, and stopped ones (by default those that
    /// ended after `now` minus `stoppedWithin`), each the best `limit` hits and a count of the rest. An empty query,
    /// or one without a word, finds nothing.
    public func search(
        _ query: String, now: Date = Date(), scope: SearchScope = .everything, limit: Int = SearchResult.shownPerSection
    ) throws -> SearchResult {
        guard let pattern = FTS5Pattern(matchingAllPrefixesIn: query) else { return SearchResult(query: query, hits: []) }
        try Task.checkCancellation()
        let fields = try database.read { try Self.bestFields(pattern, in: $0) }
        let matches = fields.compactMap { row, field -> (row: Int64, rank: SearchRank)? in
            guard let document = documents[row], scope.contains(document, now: now) else { return nil }
            return (row, SearchRank(field: field, state: document.state, time: document.time, chat: document.chat))
        }
        try Task.checkCancellation()
        let split = SearchSplit.sections(matches, limit: limit, state: \.rank.state) { $0.rank < $1.rank }
        let marks = try database.read { try Self.marks(pattern, rows: split.flatMap { $0.kept.map(\.row) }, in: $0) }
        try Task.checkCancellation()
        return SearchResult(query: query, sections: split.map { part in
            let hits = part.kept.map { SearchHit(rank: $0.rank, marked: marks[$0.row] ?? [:]) }
            return SearchSection(kind: part.kind, hits: hits, more: part.more)
        })
    }

    private static func insert(_ document: SearchDocument, into db: Database) throws -> Int64 {
        let columns = SearchField.allCases.map(\.column)
        let texts = SearchField.allCases.map { MarkedText.clean(document.fields[$0] ?? "") }
        let places = Array(repeating: "?", count: columns.count).joined(separator: ", ")
        try db.execute(
            sql: "INSERT INTO chat (\(columns.joined(separator: ", "))) VALUES (\(places))",
            arguments: StatementArguments(texts)
        )
        return db.lastInsertedRowID
    }
}

extension SearchHit {
    init(rank: SearchRank, marked: [SearchField: MarkedText]) {
        self.init(chat: rank.chat, field: rank.field, marked: marked, state: rank.state, time: rank.time)
    }
}

extension SearchField {
    var column: String {
        switch self {
        case .name: "name"
        case .title: "title"
        case .folder: "folder"
        case .summary: "summary"
        case .computer: "computer"
        }
    }
}

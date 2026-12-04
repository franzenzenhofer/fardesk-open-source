import Foundation
import GRDB

/// The queries of a search. The typed words reach SQLite only as a bound FTS5 pattern that GRDB built from them, never
/// as SQL text.
extension SearchIndex {
    /// Every row that matches `pattern`, with the best field that holds one of its words: the field `highlight()` marks
    /// first, found without reading any text. One query lists the matching rows; then one query per field, best first,
    /// asks FTS5's column filter which rows hold any of the words in that field, until every row has its field.
    static func bestFields(_ pattern: FTS5Pattern, in db: Database) throws -> [Int64: SearchField] {
        var open = Set(try Int64.fetchAll(db, sql: rowsSQL, arguments: [pattern]))
        var best: [Int64: SearchField] = [:]
        // GRDB writes the pattern as the words, each with its star, split by spaces; a word never holds a space or a
        // sign of the pattern syntax, so "any of the words" is the same words joined by OR.
        let anyWord = "(" + pattern.rawPattern.split(separator: " ").joined(separator: " OR ") + ")"
        for field in SearchField.allCases where !open.isEmpty {
            let rows = try Int64.fetchCursor(db, sql: rowsSQL, arguments: ["{\(field.column)} : \(anyWord)"])
            while let row = try rows.next() {
                if open.remove(row) != nil { best[row] = field }
            }
        }
        return best
    }

    /// The fields of `rows` with the words of `pattern` marked, for the hits a result shows; a field without a found
    /// word is left out.
    static func marks(_ pattern: FTS5Pattern, rows: [Int64], in db: Database) throws -> [Int64: [SearchField: MarkedText]] {
        guard !rows.isEmpty else { return [:] }
        let places = Array(repeating: "?", count: rows.count).joined(separator: ", ")
        let arguments: [any DatabaseValueConvertible] = [pattern] + rows.map { $0 as any DatabaseValueConvertible }
        // `+rowid`: SQLite filters the rows of one MATCH; a plain `rowid IN` would run the MATCH once per row.
        let fetched = try Row.fetchAll(db, sql: marksSQL + " AND +rowid IN (\(places))", arguments: StatementArguments(arguments))
        return Dictionary(fetched.map { ($0[0], marked($0)) }, uniquingKeysWith: { first, _ in first })
    }

    /// The marked fields of one row of `marksSQL`.
    static func marked(_ row: Row) -> [SearchField: MarkedText] {
        var marked: [SearchField: MarkedText] = [:]
        for field in SearchField.allCases {
            let highlighted: String = row[1 + field.rawValue] ?? ""
            guard highlighted.utf8.contains(1) else { continue }
            marked[field] = MarkedText(highlighted: highlighted)
        }
        return marked
    }

    private static let rowsSQL = "SELECT rowid FROM chat WHERE chat MATCH ?"

    /// The row id, then every field with the found words between `MarkedText.open` and `MarkedText.close`.
    static let marksSQL: String = {
        let marks = SearchField.allCases.map { "highlight(chat, \($0.rawValue), char(1), char(2))" }
        return "SELECT rowid, " + marks.joined(separator: ", ") + " FROM chat WHERE chat MATCH ?"
    }()
}

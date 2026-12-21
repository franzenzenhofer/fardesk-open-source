import Foundation

/// A reply that quotes a message (#448): the text the session receives is a "> quoted text" block, an empty line and the
/// answer. The same text comes back in the chat, so the own bubble splits it again (`parse`) and shows the quote as a
/// strip above the answer; this holds after a reload of the history too, since nothing but the text carries it.
public enum QuotedReply {
    /// What a quoted line starts with.
    static let marker = ">"

    /// A quote and what was written under it.
    public struct Parts: Equatable, Sendable {
        public let quote: String
        public let answer: String
    }

    /// The quote as a block (every line behind `> `, an empty line as `>`), then an empty line and `answer`. An empty
    /// answer leaves only the block. A quote of only white space is no quote: `answer` alone.
    public static func compose(quote: String, answer: String) -> String {
        let words = quote.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return answer }
        let block = words.split(separator: "\n", omittingEmptySubsequences: false)
            .map { $0.isEmpty ? marker : "\(marker) \($0)" }
            .joined(separator: "\n")
        return answer.isEmpty ? block : block + "\n\n" + answer
    }

    /// The leading quote block of `text` and the rest after the empty line that closes it; nil when the text does not
    /// start with a quote. One level of `>` is taken off, so a quote that quoted something itself keeps its own mark.
    public static func parse(_ text: String) -> Parts? {
        let lines = text.split(separator: "\n", omittingEmptySubsequences: false)
        let quoted = lines.prefix { $0.hasPrefix(marker) }
        guard !quoted.isEmpty else { return nil }
        let quote = quoted.map { line -> String in
            let body = line.dropFirst(marker.count)
            return String(body.hasPrefix(" ") ? body.dropFirst() : body)
        }.joined(separator: "\n")
        var rest = lines.dropFirst(quoted.count)
        if rest.first?.isEmpty == true { rest = rest.dropFirst() }
        return Parts(quote: quote, answer: rest.joined(separator: "\n"))
    }

    /// The words a reply to a message quotes: an own message that answers a quote lends its answer, not the quote again.
    public static func replyWords(of text: String) -> String {
        parse(text)?.answer ?? text
    }

    /// The id of the row a quote answers: the last row before `rowID` whose own words are the quote (a message with a
    /// quote of its own counts by its answer). Nil when that row is not in `rows` (not loaded yet, or it never was).
    public static func originalID(of quote: String, before rowID: String, in rows: [(id: String, text: String)]) -> String? {
        let wanted = normalized(quote)
        guard !wanted.isEmpty, let end = rows.firstIndex(where: { $0.id == rowID }) else { return nil }
        return rows[..<end].last { normalized(parse($0.text)?.answer ?? $0.text) == wanted }?.id
    }

    private static func normalized(_ text: String) -> String {
        text.trimmingCharacters(in: .whitespacesAndNewlines)
    }
}

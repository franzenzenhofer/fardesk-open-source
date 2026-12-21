import Foundation

/// What the phone's own search knows about the words in the Coordinator's draft (#544): a count only for exactly the
/// words it answered in that scope, and `unknown` while it has no answer. A genuine zero is its own outcome, told apart
/// from "not answered yet", so the draft never claims a chat is not there before the search said so.
public enum SearchFound: Equatable, Sendable {
    /// The search answered these words: this many chats match, 0 included.
    case answered(Int)
    /// The search has not answered these words (still running, or no index): no count can be stated.
    case unknown
}

/// The net below every result list (round 13 row 6, #212): "Ask the Coordinator to find it". A tap puts a text into
/// the Coordinator's composer that the owner reads and sends himself; this is that text, in his voice: what he typed,
/// and what the phone searched and found.
public enum SearchNet {
    /// The words of the row.
    public static let title = "Ask the Coordinator to find it"

    /// The most characters of the typed words the text quotes; a longer query is cut at a word.
    public static let queryLimit = 100

    /// Two plain sentences for the Coordinator. `found` is what the phone's search answered for these words in this
    /// scope: a count only when the result answered them, else that it has not answered yet. `computer` names the one
    /// computer of an Older chats search.
    public static func ask(query: String, scope: SearchScope, computer: String? = nil, found: SearchFound) -> String {
        let words = quoted(query)
        let place = scope.machine == nil ? "" : " on \(computer ?? "that computer")"
        let first = words.isEmpty ? "Find a chat\(place) for me." : "Find my chat about \(words)\(place)."
        return "\(first) My phone searched the names, titles, folders and summaries of \(searched(scope)) and \(outcome(found))."
    }

    /// The typed words on one line in straight quotes, with no quote of their own, so the Coordinator reads them as the
    /// words to look for and never as an instruction; cut at a word when longer than `queryLimit`. Empty for no words.
    static func quoted(_ query: String) -> String {
        let quotes: Set<Character> = ["\"", "\u{201C}", "\u{201D}", "\u{201E}", "\u{00AB}", "\u{00BB}"]
        let plain = String(query.map { quotes.contains($0) ? "'" : $0 })
        let line = plain.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ")
        guard !line.isEmpty else { return "" }
        return "\"\(cut(line))\""
    }

    private static func cut(_ line: String) -> String {
        guard line.count > queryLimit else { return line }
        let head = line.prefix(queryLimit)
        let atWord = head.lastIndex(of: " ").map { head[..<$0] } ?? head
        return String(atWord) + "..."
    }

    private static func searched(_ scope: SearchScope) -> String {
        let days = Int((scope.stoppedWithin ?? SearchIndex.stoppedWithin) / 86_400)
        return scope.machine == nil
            ? "its chats from all my computers (stopped ones of the last \(days) days)"
            : "the older chats of that computer it has"
    }

    /// What the phone can say after the words: a count, a real zero, or that it has no answer yet (then the text says
    /// only what was searched and that the answer is missing, never that the chat was not found, #544).
    private static func outcome(_ found: SearchFound) -> String {
        switch found {
        case .unknown: "had not finished searching when I asked, so I cannot say what it found"
        case .answered(0): "found none"
        case .answered(1): "found 1 chat, but not the one I mean"
        case .answered(let count): "found \(count) chats, but not the one I mean"
        }
    }
}

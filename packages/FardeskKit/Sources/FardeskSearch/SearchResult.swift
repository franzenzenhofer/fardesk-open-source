import FardeskStore
import Foundation

/// A field's text with the found words marked: `marks` are ranges of `text`, whole words as the index found them.
public struct MarkedText: Equatable, Sendable {
    public let text: String
    public let marks: [Range<String.Index>]

    /// The words the marks cover, in order (for tests and accessibility labels).
    public var markedWords: [String] { marks.map { String(text[$0]) } }

    static let open: Unicode.Scalar = "\u{1}"
    static let close: Unicode.Scalar = "\u{2}"

    /// A text with nothing marked.
    public init(plain: String) {
        text = plain
        marks = []
    }

    /// The text for a view: the found words strongly emphasised (bold), the rest as it is.
    public var attributed: AttributedString {
        var string = AttributedString(text)
        for mark in marks {
            guard let range = Range(mark, in: string) else { continue }
            string[range].inlinePresentationIntent = .stronglyEmphasized
        }
        return string
    }

    /// Reads a text that the index returned with `open` and `close` around each found word.
    init(highlighted: String) {
        var plain = String.UnicodeScalarView()
        var offsets: [Range<Int>] = []
        var count = 0
        var start: Int?
        for scalar in highlighted.unicodeScalars {
            if scalar == Self.open {
                start = count
            } else if scalar == Self.close, let begin = start {
                offsets.append(begin..<count)
                start = nil
            } else {
                plain.append(scalar)
                count += 1
            }
        }
        text = String(plain)
        let scalars = text.unicodeScalars
        marks = offsets.map { offset in
            let lower = scalars.index(scalars.startIndex, offsetBy: offset.lowerBound)
            return lower..<scalars.index(lower, offsetBy: offset.count)
        }
    }

    /// A text without the two marker characters, so stored text never looks like a mark.
    static func clean(_ text: String) -> String {
        guard text.unicodeScalars.contains(where: { $0 == open || $0 == close }) else { return text }
        return String(String.UnicodeScalarView(text.unicodeScalars.filter { $0 != open && $0 != close }))
    }
}

/// One chat that matched: where it hit best, every field that hit with its marked words, and what the sections and
/// the order need.
public struct SearchHit: Equatable, Sendable, Identifiable {
    public let chat: SessionRef
    public let field: SearchField
    public let marked: [SearchField: MarkedText]
    public let state: SearchState
    public let time: Date

    public var id: SessionRef { chat }

    var rank: SearchRank { SearchRank(field: field, state: state, time: time, chat: chat) }

    /// Best field first, then needs you, working, your turn, stopped, then the newest (`SearchRank`).
    static func ranked(_ lhs: SearchHit, _ rhs: SearchHit) -> Bool { lhs.rank < rhs.rank }
}

/// The sections of a result, in this fixed order. Message text is meant to come as a third section later.
public enum SearchSectionKind: Int, CaseIterable, Sendable {
    case live, stopped

    /// The header of the section.
    public var title: String {
        switch self {
        case .live: "Live"
        case .stopped: "Stopped"
        }
    }
}

public struct SearchSection: Equatable, Sendable, Identifiable {
    public let kind: SearchSectionKind
    /// The best hits of the section, at most `SearchResult.shownPerSection`.
    public let hits: [SearchHit]
    /// How many more chats matched in this section than it shows.
    public let more: Int

    public var id: SearchSectionKind { kind }
}

/// The answer to one query: only sections that have hits, in the fixed order, each cut to its best hits.
public struct SearchResult: Equatable, Sendable {
    /// A section shows at most this many hits: a phone shows about eight rows, and more words narrow the rest.
    public static let shownPerSection = 50

    public let query: String
    public let sections: [SearchSection]

    public var isEmpty: Bool { sections.isEmpty }
    public var hits: [SearchHit] { sections.flatMap(\.hits) }
    /// How many more chats matched than all sections show.
    public var more: Int { sections.reduce(0) { $0 + $1.more } }
    /// How many chats matched in all: the shown ones and the rest.
    public var found: Int { hits.count + more }

    public init(query: String, hits: [SearchHit], limit: Int = shownPerSection) {
        let split = SearchSplit.sections(hits, limit: limit, state: \.state, by: SearchHit.ranked)
        self.init(query: query, sections: split.map { SearchSection(kind: $0.kind, hits: $0.kept, more: $0.more) })
    }

    init(query: String, sections: [SearchSection]) {
        self.query = query
        self.sections = sections.filter { !$0.hits.isEmpty }
    }
}

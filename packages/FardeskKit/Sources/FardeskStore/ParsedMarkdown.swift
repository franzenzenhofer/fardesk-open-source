import Foundation

/// One assistant message, parsed: prose as attributed text, headings, tables as cells. Parsing markdown is not cheap,
/// so it happens once per text, off the main thread (`FeedRowBuilder`, `MarkdownCache`), never in a view body.
public enum ParsedMarkdown: Equatable, Sendable {
    case prose(AttributedString)
    case heading(level: Int, text: AttributedString)
    case table(header: [AttributedString], rows: [[AttributedString]])

    /// The blocks of `MarkdownBlocks.split`, each with its inline markdown (bold, italics, code, links) parsed.
    public static func parse(_ text: String) -> [ParsedMarkdown] {
        MarkdownBlocks.split(text).map { block in
            switch block {
            case .prose(let prose): .prose(inline(prose))
            case .heading(let level, let text): .heading(level: level, text: inline(text))
            case .table(let header, let rows): .table(header: header.map(inline), rows: rows.map { $0.map(inline) })
            }
        }
    }

    /// Inline markdown with the line breaks as written; text that does not parse stays as it is.
    public static func inline(_ text: String) -> AttributedString {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        return Linkify.link((try? AttributedString(markdown: text, options: options)) ?? AttributedString(text))
    }

    /// `inline` on the global executor, for a view that shows one text (the select-text sheet).
    @concurrent
    public static func inlineOffMain(_ text: String) async -> AttributedString {
        inline(text)
    }
}

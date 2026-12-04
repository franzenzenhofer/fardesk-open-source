import FardeskModels
import FardeskStore
import Foundation

/// What a result row shows of a hit besides the normal row: the title with its found words marked, and one line that
/// says where the chat is (its computer, its folder) and, when the summary hit, the summary, found words marked. So a
/// hit in a field the normal row does not show is still seen.
public struct SearchRowText: Equatable, Sendable {
    /// The shown title with marks; nil when the title holds no found word.
    public let title: MarkedText?
    /// Computer (nil on a screen of one computer), folder, the title when a name hides it and it hit, and the summary
    /// when it hit; each part with its marks.
    public let context: [MarkedText]

    public init(hit: SearchHit, session: SessionSummary, computer: String?) {
        let titleField: SearchField = session.label.name == nil ? .title : .name
        title = hit.marked[titleField].flatMap { $0.text == session.displayTitle ? $0 : nil }
        var parts: [MarkedText] = []
        if let computer { parts.append(hit.marked[.computer] ?? MarkedText(plain: computer)) }
        parts.append(hit.marked[.folder] ?? MarkedText(plain: FolderLabel.shortened(session.cwd)))
        if titleField == .name, let hidden = hit.marked[.title] { parts.append(hidden) }
        if let summary = hit.marked[.summary] { parts.append(summary) }
        context = parts
    }

    /// The context line for a view: the parts joined with the list's dot.
    public var contextLine: AttributedString {
        context.enumerated().reduce(into: AttributedString()) { line, part in
            if part.offset > 0 { line += AttributedString(TextSeparator.dot) }
            line += part.element.attributed
        }
    }
}

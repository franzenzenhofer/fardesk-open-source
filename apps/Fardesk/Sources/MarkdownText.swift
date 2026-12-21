import FardeskStore
import SwiftUI

/// Assistant markdown, parsed before it gets here (`ParsedMarkdown`, off the main thread): prose with its inline markdown
/// (bold, italics, code, links) and line breaks, headings, and pipe tables as a grid; no third-party package.
struct MarkdownText: View {
    let parts: [ParsedMarkdown]

    var body: some View {
        VStack(alignment: .leading, spacing: FeedMetrics.answerPartSpacing) {
            ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
                switch part {
                case .prose(let prose): Text(prose.styledLinks(ChatStyle.cardLink))
                case .heading(let level, let text):
                    Text(text.styledLinks(ChatStyle.cardLink)).feedFont(level <= 1 ? .title : .heading).padding(.top, FeedMetrics.headingTopPadding)
                case .table(let header, let rows): MarkdownTable(header: header, rows: rows)
                }
            }
        }
        .textSelection(.enabled)
        // Where the system draws a link in the tint, it is the link colour; the runs carry the colour too (`styledLinks`).
        .tint(ChatStyle.cardLink)
    }
}

/// Markdown of one text outside the feed (a plan), parsed off the main thread. A text the cache holds is drawn at once;
/// otherwise nothing is drawn for the moment the parse takes, so the text never jumps from raw marks to formatted.
struct LoadedMarkdownText: View {
    let text: String
    @State private var parsed: (text: String, parts: [ParsedMarkdown])?

    var body: some View {
        Group {
            if let parts = parsed.flatMap({ $0.text == text ? $0.parts : nil }) ?? MarkdownCache.shared.cached(text) {
                MarkdownText(parts: parts)
            } else {
                Color.clear.frame(height: 1)
            }
        }
        .task(id: text) { parsed = (text, await MarkdownCache.shared.parsedOffMain(text)) }
    }
}

private struct MarkdownTable: View {
    let header: [AttributedString]
    let rows: [[AttributedString]]

    var body: some View {
        ScrollView(.horizontal) {
            Grid(alignment: .leading, horizontalSpacing: FeedMetrics.tableColumnSpacing, verticalSpacing: FeedMetrics.tableRowSpacing) {
                GridRow { cells(header).font(FeedFonts.font(.tableHeader)) }
                Divider()
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    GridRow { cells(row).font(FeedFonts.font(.tableCell)) }
                }
            }
            .padding(.vertical, FeedMetrics.tableVerticalPadding)
        }
    }

    private func cells(_ values: [AttributedString]) -> some View {
        ForEach(Array(values.enumerated()), id: \.offset) { _, value in
            Text(value.styledLinks(ChatStyle.cardLink))
        }
    }
}

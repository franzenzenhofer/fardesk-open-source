import Foundation

/// The size of a feed row from its content, by arithmetic: the texts measured by CoreText (`TextMeasurer`), the fixed
/// parts measured once from the real views (`RowParts`), and every padding and spacing from `FeedMetrics`, the numbers
/// the row views draw with. Safe from any thread; the row builder measures while it builds.
///
/// Measured: own messages with words and file chips, answers (prose, headings, tables), steps lines and notes. Not
/// measured (nil): pictures (until they carry a real size), messages still on their way, and a row whose font or
/// symbol the parts do not hold. Every reader of a size handles nil.
public struct RowMeasure: Equatable, Sendable {
    private typealias M = FeedMetrics

    public let fonts: RowFonts
    public let parts: RowParts
    public let displayScale: Double
    let measurer: TextMeasurer

    public init(fonts: RowFonts, parts: RowParts, displayScale: Double, measurer: TextMeasurer = .shared) {
        self.fonts = fonts
        self.parts = parts
        self.displayScale = max(displayScale, 1)
        self.measurer = measurer
    }

    /// The size of a row with `content` in a feed `feedWidth` wide; `hasFooter` for an own message with its footer.
    public func size(of content: FeedItem.Content, hasFooter: Bool, feedWidth: Double) -> RowSize? {
        let width = M.rowWidth(feedWidth: feedWidth)
        guard width > 0 else { return nil }
        switch content {
        case .own(let text, let files): return own(text, files, hasFooter: hasFooter, width: width)
        case .answer(_, let parsed): return answer(parsed, width: width)
        case .steps(let steps): return row([steps.isRunning ? parts.stepsRunning : parts.steps], spacing: 0, width: width)
        case .note(let symbolName, let text): return note(symbolName, text, width: width).map { row([$0], spacing: 0, width: width) }
        case .pending: return nil
        }
    }

    private func own(_ text: String, _ files: [AttachedFile], hasFooter: Bool, width: Double) -> RowSize? {
        var heights: [Double] = []
        if !text.isEmpty {
            guard let box = ownBox(text, width: width) else { return nil }
            heights.append(box)
        }
        if !files.isEmpty {
            let chips = files.compactMap { $0.kind == .image ? nil : parts.chips[$0.kind.chipSymbol] }
            guard chips.count == files.count else { return nil }
            heights.append(M.stacked(chips, spacing: M.fileSpacing))
        }
        if hasFooter { heights.append(parts.footer) }
        return row(heights, spacing: M.ownPartSpacing, width: width)
    }

    /// The blue box of an own message: its quote strip (#448) when it answers a quote, then its words, inside the padding.
    private func ownBox(_ text: String, width: Double) -> Double? {
        let inner = width - M.ownLeadingGap - M.ownPadding.horizontal
        let parts = QuotedReply.parse(text)
        var heights: [Double] = []
        if let quote = parts?.quote {
            let words = inner - M.quoteBarWidth - M.quoteBarSpacing
            guard let font = fonts[.caption] else { return nil }
            heights.append(measurer.size(AttributedString(quote), font: font, width: words, lineLimit: M.quoteLineLimit).height)
        }
        let answer = parts?.answer ?? text
        if parts == nil || !answer.isEmpty {
            guard let height = height(Linkify.plain(answer), .body, width: inner) else { return nil }
            heights.append(height)
        }
        return M.stacked(heights, spacing: M.quotePartSpacing) + M.ownPadding.vertical
    }

    private func answer(_ parsed: [ParsedMarkdown], width: Double) -> RowSize? {
        let inner = width - M.cardPadding.horizontal
        var heights: [Double] = []
        for part in parsed {
            guard let height = height(of: part, width: inner) else { return nil }
            heights.append(height)
        }
        let card = M.stacked(heights, spacing: M.answerPartSpacing) + M.cardPadding.vertical
        return RowSize(width: width, height: pixels(card), parts: heights)
    }

    private func height(of part: ParsedMarkdown, width: Double) -> Double? {
        switch part {
        case .prose(let text): height(text, .body, width: width)
        case .heading(let level, let text): height(text, level <= 1 ? .title : .heading, width: width).map { $0 + M.headingTopPadding }
        case .table(let header, let rows): table(header, rows)
        }
    }

    /// Cells never wrap (the table scrolls sideways), so each grid row is as tall as its tallest cell on one line.
    private func table(_ header: [AttributedString], _ rows: [[AttributedString]]) -> Double? {
        guard let head = fonts[.tableHeader], let cell = fonts[.tableCell] else { return nil }
        let heights = [gridRow(header, head)] + rows.map { gridRow($0, cell) } + [parts.divider]
        return M.stacked(heights, spacing: M.tableRowSpacing) + 2 * M.tableVerticalPadding
    }

    private func gridRow(_ cells: [AttributedString], _ font: TextFont) -> Double {
        cells.map { height($0, font, width: TextMeasurer.unlimited) }.max() ?? 0
    }

    private func note(_ symbolName: String?, _ text: String, width: Double) -> Double? {
        guard let symbolName else { return height(AttributedString(text), .caption, width: width) }
        guard let icon = parts.noteIcons[symbolName], let font = fonts[.note] else { return nil }
        let size = measurer.size(AttributedString(text), font: font, width: width - icon.width - M.noteIconSpacing)
        return max(size.height, text.isEmpty ? parts.emptyText : 0) + (size.lines > 1 ? icon.extraMoreLines : icon.extraOneLine)
    }

    private func height(_ text: AttributedString, _ role: TextRole, width: Double) -> Double? {
        fonts[role].map { height(text, $0, width: width) }
    }

    private func height(_ text: AttributedString, _ font: TextFont, width: Double) -> Double {
        text.characters.isEmpty ? parts.emptyText : measurer.size(text, font: font, width: width).height
    }

    private func row(_ heights: [Double], spacing: Double, width: Double) -> RowSize {
        RowSize(width: width, height: pixels(M.stacked(heights, spacing: spacing)), parts: heights)
    }

    private func pixels(_ points: Double) -> Double {
        (points * displayScale).rounded() / displayScale
    }

    /// The measurer is a cache, not part of what decides a size.
    public static func == (lhs: RowMeasure, rhs: RowMeasure) -> Bool {
        lhs.fonts == rhs.fonts && lhs.parts == rhs.parts && lhs.displayScale == rhs.displayScale
    }
}

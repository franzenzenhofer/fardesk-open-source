#if canImport(AppKit) && canImport(SwiftUI)
import AppKit
import CoreText
@testable import FardeskStore
import SwiftUI
import Testing

/// The proof that measured equals drawn, on the Mac: CoreText (`TextMeasurer`, `RowMeasure`) against a hosted SwiftUI
/// text for a corpus of prose, bold, code, links, emoji, CJK, a very long address, 1 to 40 lines, three heading
/// levels and tables, at widths 212, 260 and 500 and display scales 2 and 3, within one pixel.
///
/// Each role's line box is measured from hosted texts first, the way the app's probe measures it: the line box is the
/// one thing the font's metrics do not give (see `LineBox`). Everything else is CoreText and arithmetic.
@MainActor
struct TextAgreementTests {
    private static let widths = [212.0, 260, 500]
    private static let scales = [2.0, 3.0]

    private static let corpus: [String] = [
        "Answer 12: yes, the order is kept.",
        "Some **bold words** and *italic ones* and `inline code` here, then a [link](https://example.com) to read on.",
        "**A whole bold paragraph that is long enough to wrap over several lines at the narrow widths of the test.**",
        "Run `swift test --filter FeedItemsTests --parallel` and `xcodebuild -scheme Fardesk build` then report back.",
        "Mixed **bold `code` inside** and ~~struck~~ text with *emphasis **both***.",
        "```swift\nlet total = pages.reduce(0, +)\nprint(total)\n```",
        "Emoji 🎉🚀 in a line with text that wraps, maybe 👍🏽 and more 🧑‍💻 here, and a flag 🇦🇹 too.",
        "中文文本测试，这是一段很长的中文句子，用来测试换行的效果和行高。日本語の文もあります。한국어 문장도 있습니다.",
        "See https://example.com/reports/a-very-long-path/that-never-breaks/because-it-has-no-spaces/totals.html?page=12&sort=desc for it.",
        "A line that ends with a break\n",
    ] + [1, 2, 3, 7, 20, 40].map { count in
        (1...count).map { "Line \($0) of a list: the parser keeps the page order and the totals." }.joined(separator: "\n")
    }

    /// The SwiftUI font of each role, as the feed's rows draw it: own words and prose in the default font.
    private static let swiftUIFonts: [TextRole: Font] = [
        .title: Font.title3.bold(), .heading: .headline, .tableHeader: Font.subheadline.bold(),
        .tableCell: .subheadline, .note: .subheadline, .caption: .caption,
    ]

    private func hosted(_ view: some View, width: Double, scale: Double) -> Double {
        let controller = NSHostingController(rootView: view.environment(\.displayScale, scale))
        return Double(controller.sizeThatFits(in: CGSize(width: width, height: 100_000)).height)
    }

    /// A text in a role's font, as a row draws it (no font at all for the default).
    private func styled(_ text: Text, _ role: TextRole) -> Text {
        Self.swiftUIFonts[role].map { text.font($0) } ?? text
    }

    /// A one-line text in a variant: the same modifiers inline markdown asks SwiftUI for.
    private func oneLine(_ role: TextRole, _ variant: FontVariant) -> Text {
        styled(Text(verbatim: "Ag"), role).bold(variant.isBold).italic(variant.isItalic).monospaced(variant.isCode)
    }

    private func textFont(_ role: TextRole, scale: Double) -> TextFont {
        let font = Self.swiftUIFonts[role] ?? .body
        let context = EnvironmentValues().fontResolutionContext
        let variants = [font, font.bold(), font.italic(), font.bold().italic(), font.monospaced(), font.monospaced().bold()]
        var sizes: [FeedProbe.Part: CGSize] = [.lines(role): CGSize(width: 0, height: hosted(styled(Text(verbatim: FeedProbe.manyLines), role), width: 2000, scale: scale))]
        for variant in FontVariant.allCases {
            sizes[.line(role, variant)] = CGSize(width: 0, height: hosted(oneLine(role, variant), width: 2000, scale: scale))
        }
        let line = FeedProbe.lineBox(role, sizes, scale: scale) ?? LineBox(first: 0, pitch: 0, scale: scale)
        return TextFont(fonts: variants.map { $0.resolve(in: context).ctFont }, line: line)
    }

    /// Every text of the corpus in every role, width and scale: the measured height against the hosted text's.
    @Test(arguments: TextRole.allCases)
    func textsAgreeWithinOnePixel(_ role: TextRole) throws {
        let measurer = TextMeasurer(limit: 500)
        var misses: [String] = []
        for scale in Self.scales {
            let font = textFont(role, scale: scale)
            for width in Self.widths {
                for sample in Self.corpus {
                    let text = ParsedMarkdown.inline(sample)
                    let measured = measurer.size(text, font: font, width: width).height
                    let drawn = hosted(styled(Text(text), role), width: width, scale: scale)
                    if abs(measured - drawn) > 1 / scale + 0.001 {
                        misses.append("\(role) \(width) pt @\(scale)x: measured \(measured), drawn \(drawn): \(sample.prefix(40))")
                    }
                }
            }
        }
        #expect(misses.isEmpty, "\(misses.count) texts differ by more than a pixel:\n\(misses.joined(separator: "\n"))")
    }

    /// Whole answers (prose, three heading levels, a table) and own messages: `RowMeasure` against the same stacks,
    /// paddings and grid the row views draw.
    @Test func rowsAgreeWithinOnePixel() throws {
        var misses: [String] = []
        for scale in Self.scales {
            let fonts = RowFonts(Dictionary(uniqueKeysWithValues: TextRole.allCases.map { ($0, textFont($0, scale: scale)) }))
            let divider = hosted(Grid { Divider() }, width: 100, scale: scale)
            let empty = hosted(Text(AttributedString()), width: 100, scale: scale)
            let parts = RowParts(chips: [:], footer: 0, steps: 0, stepsRunning: 0, noteIcons: [:], divider: divider, emptyText: empty)
            let measure = RowMeasure(fonts: fonts, parts: parts, displayScale: scale, measurer: TextMeasurer(limit: 500))
            for width in Self.widths {
                let feedWidth = width + 2 * FeedMetrics.feedPadding
                for (name, content, view) in rows(width: width) {
                    let size = try #require(measure.size(of: content, hasFooter: false, feedWidth: feedWidth))
                    let drawn = hosted(view, width: width, scale: scale)
                    if abs(size.height - drawn) > 1 / scale + 0.001 {
                        misses.append("\(name) \(width) pt @\(scale)x: measured \(size.height), drawn \(drawn), parts \(size.parts)"
                            + ", drawn parts \(drawnParts(content, width: width, scale: scale))")
                    }
                }
            }
        }
        #expect(misses.isEmpty, "\(misses.count) rows differ by more than a pixel:\n\(misses.joined(separator: "\n"))")
    }

    private func rows(width: Double) -> [(String, FeedItem.Content, AnyView)] {
        let markdown = [
            "# Summary of the report", "Some **bold** text with `code` and a [link](https://example.com) 🎉 that wraps.",
            "## Second level heading that is long enough to wrap at a narrow width", "### Third level",
            "| File | Pages | **Total** |\n|---|---|---|\n| `notes.md` | 3 | 88.00 |\n| report.pdf 🎉 | 12 | **1,204.50** |\n| | | 中文 |",
            "```swift\nlet total = pages.reduce(0, +)\n```",
            "Read https://example.com/reports/a-very-long-path/that-never-breaks/because-it-has-no-spaces/totals.html",
        ].joined(separator: "\n\n")
        let parsed = ParsedMarkdown.parse(markdown)
        let own = "A message of mine that is long enough to wrap twice at the narrow widths 👍 https://example.com/a/b/c"
        return [
            ("answer", .answer(text: markdown, parts: parsed), AnyView(answerCard(parsed).frame(width: width))),
            ("own", .own(text: own, files: []), AnyView(ownBox(own).frame(width: width))),
        ]
    }

    /// The answer's parts each hosted alone, for the message of a miss.
    private func drawnParts(_ content: FeedItem.Content, width: Double, scale: Double) -> [Double] {
        guard case .answer(_, let parts) = content else { return [] }
        return parts.map { hosted(part($0), width: width - FeedMetrics.cardPadding.horizontal, scale: scale) }
    }

    private func answerCard(_ parts: [ParsedMarkdown]) -> some View {
        VStack(alignment: .leading, spacing: FeedMetrics.answerPartSpacing) {
            ForEach(Array(parts.enumerated()), id: \.offset) { _, value in part(value) }
        }
        .padding(insets(FeedMetrics.cardPadding))
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private func part(_ part: ParsedMarkdown) -> some View {
        switch part {
        case .prose(let text): Text(text)
        case .heading(let level, let text):
            Text(text).font(level == 1 ? Font.title3.bold() : .headline).padding(.top, FeedMetrics.headingTopPadding)
        case .table(let header, let rows): table(header, rows)
        }
    }

    private func table(_ header: [AttributedString], _ rows: [[AttributedString]]) -> some View {
        ScrollView(.horizontal) {
            Grid(alignment: .leading, horizontalSpacing: FeedMetrics.tableColumnSpacing, verticalSpacing: FeedMetrics.tableRowSpacing) {
                GridRow { ForEach(header.indices, id: \.self) { Text(header[$0]) } }.font(Font.subheadline.bold())
                Divider()
                ForEach(rows.indices, id: \.self) { row in
                    GridRow { ForEach(rows[row].indices, id: \.self) { Text(rows[row][$0]) } }.font(.subheadline)
                }
            }
            .padding(.vertical, FeedMetrics.tableVerticalPadding)
        }
    }

    private func ownBox(_ text: String) -> some View {
        HStack(spacing: 0) {
            Spacer(minLength: FeedMetrics.ownLeadingGap)
            Text(text).padding(insets(FeedMetrics.ownPadding))
        }
    }

    private func insets(_ value: FeedMetrics.Insets) -> EdgeInsets {
        EdgeInsets(top: value.top, leading: value.leading, bottom: value.bottom, trailing: value.trailing)
    }
}
#endif

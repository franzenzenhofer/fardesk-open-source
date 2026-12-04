import CoreText
@testable import FardeskStore
import Foundation
import Testing

/// The CoreText measurer: stable, monotonic in the width, capped by a line limit, and its cache of 500 keyed by text,
/// font, size, line limit and width.
struct TextMeasurerTests {
    private typealias F = MeasureFixtures
    private let long = ParsedMarkdown.inline(
        "A **long** paragraph with `code`, a [link](https://example.com) and 🎉 that wraps over several lines when narrow."
    )

    @Test func theSameInputGivesTheSameHeight() {
        let measurer = TextMeasurer(limit: 10)
        let first = measurer.size(long, font: F.font(), width: 200)
        let fresh = TextMeasurer(limit: 10).size(long, font: F.font(), width: 200)
        #expect(first == measurer.size(long, font: F.font(), width: 200) && first == fresh)
        #expect(first.lines > 1 && first.height == 20 + Double(first.lines - 1) * 22 && first.width <= 200)
    }

    @Test func aNarrowerTextIsNeverShorter() {
        let measurer = TextMeasurer(limit: 500)
        var previous = 0.0
        for width in stride(from: 600.0, through: 40, by: -7) {
            let height = measurer.size(long, font: F.font(), width: width).height
            #expect(height >= previous, "at \(width) pt")
            previous = height
        }
        #expect(previous > measurer.size(long, font: F.font(), width: 600).height)
    }

    @Test func aLineLimitCapsTheHeight() {
        let measurer = TextMeasurer(limit: 10)
        let free = measurer.size(long, font: F.font(), width: 120)
        let capped = measurer.size(long, font: F.font(), width: 120, lineLimit: 2)
        #expect(free.lines > 2 && capped.lines == 2 && capped.height == 42)
        #expect(measurer.size(long, font: F.font(), width: 120, lineLimit: 1).height == 20)
    }

    @Test func lineBreaksEmptyTextsAndTheLastLineBreak() {
        let measurer = TextMeasurer(limit: 10)
        #expect(measurer.size(F.plain(""), font: F.font(), width: 200) == TextSize(width: 0, height: 0, lines: 0))
        #expect(measurer.size(F.plain("a\nb\nc"), font: F.font(), width: 200).lines == 3)
        #expect(measurer.size(F.plain("a\n"), font: F.font(), width: 200).lines == 2)
        #expect(measurer.size(F.plain("a\nb\nc"), font: F.font(), width: 200).height == 20 + 2 * 22)
    }

    @Test func theKeySeparatesTextFontSizeLimitAndWidth() {
        let measurer = TextMeasurer(limit: 10)
        _ = measurer.size(long, font: F.font(), width: 200)
        _ = measurer.size(long, font: F.font(), width: 200)
        #expect(measurer.count == 1)
        _ = measurer.size(long, font: F.font(size: 15), width: 200)
        _ = measurer.size(long, font: F.font(), width: 201)
        _ = measurer.size(long, font: F.font(), width: 200, lineLimit: 3)
        _ = measurer.size(F.plain("other"), font: F.font(), width: 200)
        _ = measurer.size(long, font: F.fonts[.title]!, width: 200)
        #expect(measurer.count == 6)
        let bold = TextSizeKey(text: long, fontName: "A", fontSize: 17, lineLimit: nil, width: 200)
        #expect(bold != TextSizeKey(text: long, fontName: "B", fontSize: 17, lineLimit: nil, width: 200))
    }

    /// The line box is not cached: the same line breaks in another line box give that box's height.
    @Test func theLineBoxGivesTheHeight() {
        let measurer = TextMeasurer(limit: 10)
        let tall = F.font(first: 40, pitch: 50.4, scale: 2)
        #expect(measurer.size(F.plain("a\nb"), font: F.font(), width: 200).height == 42)
        #expect(measurer.size(F.plain("a\nb"), font: tall, width: 200).height == 90.5)
        #expect(LineBox(first: 20.2, pitch: 20.29, scale: 3).height(lines: 3, last: []) == 182.0 / 3)
        #expect(LineBox(first: 20, pitch: 20, scale: 0).scale == 1)
    }

    /// Every line but the last is one pitch tall; the last is as tall as one line of the tallest variant it holds.
    @Test func theLastLineIsAsTallAsItsTallestVariant() {
        let measurer = TextMeasurer(limit: 10)
        let heavy = LineBox(oneLine: [20, 21, 20, 20, 20, 20], pitch: 22, scale: 3)
        let font = TextFont(fonts: F.font().fonts, line: heavy)
        #expect(measurer.size(ParsedMarkdown.inline("**bold** first\nplain second"), font: font, width: 300).height == 42)
        #expect(measurer.size(ParsedMarkdown.inline("plain first\n**bold** second"), font: font, width: 300).height == 43)
        #expect(measurer.size(ParsedMarkdown.inline("a **bold** word"), font: font, width: 300).height == 21)
        // The empty line after the break is in the break's font (regular).
        #expect(measurer.size(ParsedMarkdown.inline("**bold line**\n"), font: font, width: 300).height == 42)
        #expect(FontVariant(nil) == .regular && FontVariant([.emphasized, .stronglyEmphasized]) == .boldItalic)
        #expect(FontVariant.allCases.filter(\.isBold) == [.bold, .boldItalic, .codeBold])
        #expect(FontVariant.allCases.filter(\.isItalic) == [.italic, .boldItalic])
        #expect(FontVariant.allCases.filter(\.isCode) == [.code, .codeBold])
    }

    @Test func theCacheHoldsFiveHundredTexts() {
        let measurer = TextMeasurer.shared
        #expect(TextMeasurer.limit == 500)
        let own = TextMeasurer(limit: TextMeasurer.limit)
        for index in 0..<600 { _ = own.size(F.plain("text \(index)"), font: F.font(), width: 200) }
        #expect(own.count == 500)
        #expect(measurer !== own)
    }

    @Test func eachRunIsSetInTheFontSwiftUIDrawsItIn() {
        let text = ParsedMarkdown.inline("plain **bold** *italic* ***both*** `code` **`bold code`**")
        let runs = TextMeasurer.runs(text, font: F.font())
        let string = runs.string
        let font = F.font()
        let names = (0..<string.length).compactMap { index -> String? in
            let value = string.attribute(NSAttributedString.Key(kCTFontAttributeName as String), at: index, effectiveRange: nil)
            return value.map { CTFontCopyPostScriptName($0 as! CTFont) as String }
        }
        let expected = Set([font[.regular], font[.bold], font[.italic], font[.code]].map { CTFontCopyPostScriptName($0) as String })
        #expect(Set(names) == expected && names.count == string.length)
        #expect(runs.variants(from: 0, to: string.length) == Set(FontVariant.allCases))
    }
}

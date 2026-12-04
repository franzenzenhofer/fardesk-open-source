import CoreText
@testable import FardeskStore
import Foundation

/// System fonts and made-up line boxes and parts for the measuring tests: the arithmetic is checked against numbers
/// computed by hand, CoreText only decides the line breaks.
enum MeasureFixtures {
    static func font(size: Double = 17, first: Double = 20, pitch: Double = 22, scale: Double = 3) -> TextFont {
        let regular = CTFontCreateUIFontForLanguage(.system, size, nil)!
        let bold = CTFontCreateCopyWithSymbolicTraits(regular, size, nil, .traitBold, .traitBold) ?? regular
        let italic = CTFontCreateCopyWithSymbolicTraits(regular, size, nil, .traitItalic, .traitItalic) ?? regular
        let code = CTFontCreateUIFontForLanguage(.userFixedPitch, size, nil)!
        return TextFont(fonts: [regular, bold, italic, bold, code, code], line: LineBox(first: first, pitch: pitch, scale: scale))
    }

    /// Body 20 + 22 per line, title 30, heading 24, table header 18, cells 17, notes 18 + 20, caption 15 + 16.
    static let fonts = RowFonts([
        .body: font(), .title: font(size: 20, first: 30, pitch: 32), .heading: font(first: 24, pitch: 26),
        .tableHeader: font(size: 15, first: 18, pitch: 20), .tableCell: font(size: 15, first: 17, pitch: 19),
        .note: font(size: 15, first: 18, pitch: 20), .caption: font(size: 12, first: 15, pitch: 16),
    ])

    static let parts = RowParts(
        chips: ["waveform": 30, "doc": 31], footer: 16, steps: 18, stepsRunning: 20,
        noteIcons: [FardeskSymbol.question: .init(width: 20, extraOneLine: 1, extraMoreLines: 0)], divider: 1,
        emptyText: 14
    )

    static func measure(_ measurer: TextMeasurer = TextMeasurer(limit: 50), fonts: RowFonts = fonts, scale: Double = 3) -> RowMeasure {
        RowMeasure(fonts: fonts, parts: parts, displayScale: scale, measurer: measurer)
    }

    static func style(width: Double = 320, measure: RowMeasure? = measure()) -> FeedStyle {
        FeedStyle(width: width, textSize: 3, boldText: false, displayScale: 3, measure: measure)
    }

    static func plain(_ text: String) -> AttributedString { AttributedString(text) }
}

import CoreText
import Foundation
import Synchronization

/// What decides how a text breaks into lines: the text with its inline markdown, the font, the line limit and the
/// width it is laid out in.
public struct TextSizeKey: Hashable, Sendable {
    public let text: AttributedString
    public let fontName: String
    public let fontSize: Double
    public let lineLimit: Int?
    public let width: Double
}

/// A text laid out: its widest line and its height, both in points.
public struct TextSize: Equatable, Sendable {
    public let width: Double
    public let height: Double
    public let lines: Int
}

/// Measures text with CoreText, off screen and from any thread, the way a SwiftUI `Text` lays it out: CoreText breaks
/// the lines, the role's `LineBox` (measured from real texts) gives their height. The line breaks of the last 500
/// texts are kept (`LRUCache`), so a chat opened again, a rotation back or a style change back measures nothing.
public final class TextMeasurer: Sendable {
    public static let limit = 500
    public static let shared = TextMeasurer(limit: limit)
    /// Wide enough for any line: the width of a text that never wraps (a table cell).
    public static let unlimited = 1_000_000.0

    struct Layout: Sendable {
        let lines: Int
        let width: Double
        /// The font variants in the last line: they decide its height.
        let last: Set<FontVariant>
    }

    /// The text as CoreText takes it, with the variant of each run (UTF-16 offsets).
    struct Runs {
        let string: NSAttributedString
        let variants: [(start: Int, end: Int, variant: FontVariant)]

        func variants(from start: Int, to end: Int) -> Set<FontVariant> {
            Set(variants.lazy.filter { $0.start < end && $0.end > start }.map(\.variant))
        }
    }

    private let layouts: Mutex<LRUCache<TextSizeKey, Layout>>

    public init(limit: Int) {
        layouts = Mutex(LRUCache(limit: limit))
    }

    /// How many line breaks are held.
    public var count: Int { layouts.withLock { $0.count } }

    /// The size of `text` in `font`, `width` points wide, at most `lineLimit` lines.
    public func size(_ text: AttributedString, font: TextFont, width: Double, lineLimit: Int? = nil) -> TextSize {
        let key = TextSizeKey(text: text, fontName: font.name, fontSize: font.size, lineLimit: lineLimit, width: width)
        let layout = layouts.withLock { $0.value(for: key) } ?? {
            let made = Self.layout(Self.runs(text, font: font), width: width, lineLimit: lineLimit)
            layouts.withLock { $0.set(made, for: key) }
            return made
        }()
        return TextSize(width: layout.width, height: font.line.height(lines: layout.lines, last: layout.last), lines: layout.lines)
    }

    /// `text` with every run in the font SwiftUI draws it in.
    static func runs(_ text: AttributedString, font: TextFont) -> Runs {
        let result = NSMutableAttributedString()
        let key = NSAttributedString.Key(kCTFontAttributeName as String)
        var variants: [(start: Int, end: Int, variant: FontVariant)] = []
        for run in text.runs {
            let piece = String(text.characters[run.range])
            let variant = FontVariant(run.inlinePresentationIntent)
            variants.append((result.length, result.length + piece.utf16.count, variant))
            result.append(NSAttributedString(string: piece, attributes: [key: font[variant]]))
        }
        return Runs(string: result, variants: variants)
    }

    /// The lines CoreText breaks the text into at `width`, the widest of them without its trailing spaces, and the
    /// variants of the last line.
    private static func layout(_ runs: Runs, width: Double, lineLimit: Int?) -> Layout {
        let length = runs.string.length
        guard length > 0 else { return Layout(lines: 0, width: 0, last: []) }
        let typesetter = CTTypesetterCreateWithAttributedString(runs.string)
        let limit = lineLimit ?? Int.max
        var start = 0
        var lines = 0
        var widest = 0.0
        var last: Set<FontVariant> = []
        while start < length, lines < limit {
            let count = max(CTTypesetterSuggestLineBreak(typesetter, start, width), 1)
            let line = CTTypesetterCreateLine(typesetter, CFRange(location: start, length: count))
            widest = max(widest, CTLineGetTypographicBounds(line, nil, nil, nil) - CTLineGetTrailingWhitespaceWidth(line))
            last = runs.variants(from: start, to: start + count)
            lines += 1
            start += count
        }
        // A text that ends with a line break draws an empty line after it, in the font of that break.
        if lines < limit, runs.string.string.last?.isNewline == true {
            lines += 1
            last = runs.variants(from: length - 1, to: length)
        }
        return Layout(lines: lines, width: widest.rounded(.up), last: last)
    }
}

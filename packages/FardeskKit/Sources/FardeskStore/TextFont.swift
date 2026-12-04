import CoreText
import Foundation

/// What a text in a feed row is: each role has one font in the app (`FeedFonts`) and is measured with it.
public enum TextRole: String, CaseIterable, Sendable {
    /// Own messages and answer prose.
    case body
    /// A first-level heading in an answer.
    case title
    /// Every other heading in an answer.
    case heading
    case tableHeader
    case tableCell
    /// A note with a symbol.
    case note
    /// A note without a symbol.
    case caption
}

/// The fonts inline markdown puts into a text of one role: the role's font, and the same in bold, italics and code.
public enum FontVariant: Int, CaseIterable, Sendable {
    case regular, bold, italic, boldItalic, code, codeBold

    public var isBold: Bool { [.bold, .boldItalic, .codeBold].contains(self) }
    public var isItalic: Bool { [.italic, .boldItalic].contains(self) }
    public var isCode: Bool { [.code, .codeBold].contains(self) }

    /// The variant SwiftUI draws a run with these inline intents in.
    init(_ intent: InlinePresentationIntent?) {
        let intent = intent ?? []
        let strong = intent.contains(.stronglyEmphasized)
        self = if intent.contains(.code) { strong ? .codeBold : .code }
            else if intent.contains(.emphasized) { strong ? .boldItalic : .italic }
            else { strong ? .bold : .regular }
    }
}

/// How tall SwiftUI draws the lines of one role, measured from real texts once per style (the app's
/// `FeedPartsProbe`): every line but the last is `pitch` tall; the last is as tall as a text of one line in the
/// tallest variant it holds. SwiftUI's line box does not follow from the font's metrics alone (on the Mac, the
/// headline in bold is SF Heavy, with the same ascent plus descent as SF Bold, and one line of it draws 19 points
/// where SF Bold draws 18 1/3 at 3x).
public struct LineBox: Equatable, Sendable {
    /// By `FontVariant.rawValue`: the height of a text of one line in that variant.
    public let oneLine: [Double]
    public let pitch: Double
    /// Heights are rounded to this many pixels per point.
    public let scale: Double

    public init(oneLine: [Double], pitch: Double, scale: Double) {
        precondition(oneLine.count == FontVariant.allCases.count, "one height per variant")
        self.oneLine = oneLine
        self.pitch = pitch
        self.scale = max(scale, 1)
    }

    /// Every variant one line as tall as the regular one.
    public init(first: Double, pitch: Double, scale: Double) {
        self.init(oneLine: FontVariant.allCases.map { _ in first }, pitch: pitch, scale: scale)
    }

    /// The height of `lines` lines whose last line holds `last`, on whole pixels; nothing for no line.
    public func height(lines: Int, last: Set<FontVariant> = []) -> Double {
        guard lines > 0 else { return 0 }
        let lastLine = (last.isEmpty ? [.regular] : last).map { oneLine[$0.rawValue] }.max() ?? 0
        return ((Double(lines - 1) * pitch + lastLine) * scale).rounded() / scale
    }
}

/// The fonts of one text role, as CoreText fonts the app resolved from its SwiftUI fonts (one per `FontVariant`), and
/// the role's line box.
///
/// `@unchecked Sendable`: a `CTFont` is immutable and CoreText is safe to use from any thread.
public struct TextFont: @unchecked Sendable, Equatable {
    /// By `FontVariant.rawValue`.
    public let fonts: [CTFont]
    public let line: LineBox
    /// The PostScript name and size of the regular font: what the measurement cache keys on.
    public let name: String
    public let size: Double
    /// The names of every variant, so two sets of fonts compare in one string.
    private let names: String

    public init(fonts: [CTFont], line: LineBox) {
        precondition(fonts.count == FontVariant.allCases.count, "one font per variant")
        self.fonts = fonts
        self.line = line
        name = CTFontCopyPostScriptName(fonts[0]) as String
        size = Double(CTFontGetSize(fonts[0]))
        names = fonts.map { "\(CTFontCopyPostScriptName($0)) \(CTFontGetSize($0))" }.joined(separator: ",")
    }

    subscript(variant: FontVariant) -> CTFont { fonts[variant.rawValue] }

    public static func == (lhs: TextFont, rhs: TextFont) -> Bool {
        lhs.names == rhs.names && lhs.line == rhs.line
    }
}

/// The fonts of every text role for one style.
public struct RowFonts: Equatable, Sendable {
    private let fonts: [TextRole: TextFont]

    public init(_ fonts: [TextRole: TextFont]) {
        self.fonts = fonts
    }

    public subscript(role: TextRole) -> TextFont? { fonts[role] }
}

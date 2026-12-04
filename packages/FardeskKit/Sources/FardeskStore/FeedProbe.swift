import CoreGraphics

/// What the app measures from its real views once per style (its `FeedPartsProbe`, drawn hidden behind the feed), and
/// how the readings become line boxes and fixed parts. Only text breaks are left to CoreText; everything SwiftUI
/// decides on its own (a line's height, a symbol, a chip, a spinner, a rule) is read from the views.
public enum FeedProbe {
    /// One reading of the probe: what was drawn.
    public enum Part: Hashable, Sendable {
        /// "Ag" on one line in a role's font, in a variant.
        case line(TextRole, FontVariant)
        /// `pitchLines` lines of "Ag" in a role's font: the distance from one line to the next.
        case lines(TextRole)
        case chip(symbol: String)
        case footer
        case steps
        case stepsRunning
        /// A note with this symbol and one line of words, or two.
        case note(symbol: String, twoLines: Bool)
        case noteIcon(symbol: String)
        case divider
        case emptyText
    }

    /// The line boxes of every role and the fixed parts.
    public struct Reading: Equatable, Sendable {
        public let lines: [TextRole: LineBox]
        public let parts: RowParts
    }

    /// Enough lines that the pitch is exact to a fraction of a pixel per line.
    public static let pitchLines = 41
    public static let manyLines = Array(repeating: "Ag", count: pitchLines).joined(separator: "\n")

    /// Everything the probe draws.
    public static let parts: [Part] = TextRole.allCases.flatMap { role in FontVariant.allCases.map { .line(role, $0) } + [.lines(role)] }
        + AttachedFile.Kind.chipSymbols.map { .chip(symbol: $0) } + [.footer, .steps, .stepsRunning, .divider, .emptyText]
        + RowParts.noteSymbols.flatMap { [.note(symbol: $0, twoLines: false), .note(symbol: $0, twoLines: true), .noteIcon(symbol: $0)] }

    /// The line box of `role` from its readings; nil while one is missing.
    public static func lineBox(_ role: TextRole, _ sizes: [Part: CGSize], scale: Double) -> LineBox? {
        let oneLine = FontVariant.allCases.compactMap { sizes[.line(role, $0)].map { Double($0.height) } }
        guard oneLine.count == FontVariant.allCases.count, let many = sizes[.lines(role)] else { return nil }
        return LineBox(oneLine: oneLine, pitch: (Double(many.height) - oneLine[0]) / Double(pitchLines - 1), scale: scale)
    }

    /// Everything measured, or nil while a reading is missing.
    public static func reading(_ sizes: [Part: CGSize], scale: Double) -> Reading? {
        guard parts.allSatisfy({ sizes[$0] != nil }) else { return nil }
        let lines = Dictionary(uniqueKeysWithValues: TextRole.allCases.compactMap { role in lineBox(role, sizes, scale: scale).map { (role, $0) } })
        guard let note = lines[.note] else { return nil }
        func height(_ part: Part) -> Double { Double(sizes[part]?.height ?? 0) }
        let icons = Dictionary(uniqueKeysWithValues: RowParts.noteSymbols.map { symbol in
            (symbol, RowParts.NoteIcon(
                width: Double(sizes[.noteIcon(symbol: symbol)]?.width ?? 0),
                extraOneLine: height(.note(symbol: symbol, twoLines: false)) - note.height(lines: 1),
                extraMoreLines: height(.note(symbol: symbol, twoLines: true)) - note.height(lines: 2)
            ))
        })
        let chips = Dictionary(uniqueKeysWithValues: AttachedFile.Kind.chipSymbols.map { ($0, height(.chip(symbol: $0))) })
        let parts = RowParts(
            chips: chips, footer: height(.footer), steps: height(.steps), stepsRunning: height(.stepsRunning), noteIcons: icons,
            divider: height(.divider), emptyText: height(.emptyText)
        )
        return Reading(lines: lines, parts: parts)
    }
}

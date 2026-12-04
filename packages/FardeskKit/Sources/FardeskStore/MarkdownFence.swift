import Foundation

/// The one rule for fenced code in markdown, shared by `MarkdownBlocks` and `SpokenText`: a line of three or more
/// backticks or tildes opens a fence (with or without a language), the fence closes on the same character with at
/// least as many marks and nothing after them. Everything between is code: no headings, no tables.
struct MarkdownFence {
    enum Role: Equatable {
        case outside
        /// An opening or closing fence line.
        case marker
        case inside
    }

    private static let minimumRun = 3
    private var open: (character: Character, length: Int)?

    mutating func classify(_ line: Substring) -> Role {
        let trimmed = line.drop { $0 == " " || $0 == "\t" }
        guard let first = trimmed.first, first == "`" || first == "~" else { return open == nil ? .outside : .inside }
        let run = trimmed.prefix { $0 == first }.count
        guard run >= Self.minimumRun else { return open == nil ? .outside : .inside }
        guard let current = open else {
            // "```code```" on one line is inline code, not a fence (a backtick fence's info string has no backtick).
            if first == "`", trimmed.dropFirst(run).contains("`") { return .outside }
            open = (first, run)
            return .marker
        }
        let closes = current.character == first && run >= current.length
            && trimmed.dropFirst(run).allSatisfy { $0 == " " || $0 == "\t" }
        guard closes else { return .inside }
        open = nil
        return .marker
    }
}

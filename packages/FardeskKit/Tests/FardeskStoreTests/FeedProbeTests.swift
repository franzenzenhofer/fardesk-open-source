import CoreGraphics
@testable import FardeskStore
import Testing

/// The probe's readings become line boxes and fixed parts; nothing comes out while a reading is missing.
struct FeedProbeTests {
    /// Made-up readings: "Ag" 20 pt (21 in bold), 41 lines 900 pt, notes 21 and 43 pt, icons 18 pt wide.
    private func readings() -> [FeedProbe.Part: CGSize] {
        var sizes: [FeedProbe.Part: CGSize] = [:]
        for part in FeedProbe.parts {
            let height: Double = switch part {
            case .line(_, let variant): variant.isBold ? 21 : 20
            case .lines: 900
            case .chip(let symbol): symbol == "doc" ? 30 : 31
            case .footer: 16
            case .steps: 18
            case .stepsRunning: 19
            case .note(_, let twoLines): twoLines ? 43 : 21
            case .noteIcon: 15
            case .divider: 1
            case .emptyText: 14
            }
            sizes[part] = CGSize(width: 18, height: height)
        }
        return sizes
    }

    @Test func theReadingsBecomeLineBoxesAndParts() throws {
        let reading = try #require(FeedProbe.reading(readings(), scale: 3))
        let body = try #require(reading.lines[.body])
        // (900 - 20) / 40 = 22 per line; the last line in bold is 21.
        #expect(body.pitch == 22 && body.oneLine == [20, 21, 20, 21, 20, 21] && body.scale == 3)
        #expect(body.height(lines: 3) == 64 && body.height(lines: 3, last: [.bold]) == 65)
        #expect(reading.lines.count == TextRole.allCases.count)
        let parts = reading.parts
        #expect(parts.chips == ["waveform": 31, "doc": 30] && parts.footer == 16 && parts.steps == 18 && parts.stepsRunning == 19)
        #expect(parts.divider == 1 && parts.emptyText == 14)
        // One line of notes is 20, two are 42: the symbol adds 1 to each.
        #expect(parts.noteIcons[FardeskSymbol.question] == RowParts.NoteIcon(width: 18, extraOneLine: 1, extraMoreLines: 1))
        #expect(parts.noteIcons.count == RowParts.noteSymbols.count)
    }

    @Test func nothingComesOutWhileAReadingIsMissing() {
        var sizes = readings()
        sizes[.divider] = nil
        #expect(FeedProbe.reading(sizes, scale: 3) == nil)
        sizes = readings()
        sizes[.line(.caption, .codeBold)] = nil
        #expect(FeedProbe.lineBox(.caption, sizes, scale: 3) == nil && FeedProbe.lineBox(.body, sizes, scale: 3) != nil)
        #expect(FeedProbe.manyLines.split(separator: "\n").count == FeedProbe.pitchLines)
        #expect(Set(FeedProbe.parts).count == FeedProbe.parts.count)
    }
}

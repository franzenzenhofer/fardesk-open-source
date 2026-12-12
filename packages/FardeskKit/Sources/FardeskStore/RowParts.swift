/// The parts of a row that are no text CoreText can measure, measured once per style from the real views by the app
/// (`FeedPartsProbe`), never per row.
public struct RowParts: Equatable, Sendable {
    /// A note's symbol: how wide it is, and how much taller than its words the note is with one line and with more.
    public struct NoteIcon: Equatable, Sendable {
        public let width: Double
        public let extraOneLine: Double
        public let extraMoreLines: Double

        public init(width: Double, extraOneLine: Double, extraMoreLines: Double) {
            self.width = width
            self.extraOneLine = extraOneLine
            self.extraMoreLines = extraMoreLines
        }
    }

    /// The height of a file chip, by its symbol (`AttachedFile.Kind.chipSymbol`).
    public let chips: [String: Double]
    /// The footer under an own message (time and mark slot).
    public let footer: Double
    /// The steps line, and the same line while a step runs (with its spinner).
    public let steps: Double
    public let stepsRunning: Double
    /// By symbol name: the symbols notes are drawn with.
    public let noteIcons: [String: NoteIcon]
    /// The rule under a table's header.
    public let divider: Double
    /// A text with no characters: SwiftUI draws it as tall as one line of a font of its own (14 points on the Mac, in
    /// every role), not zero. The markdown split leaves such parts between some blocks.
    public let emptyText: Double

    public init(
        chips: [String: Double], footer: Double, steps: Double, stepsRunning: Double, noteIcons: [String: NoteIcon],
        divider: Double, emptyText: Double
    ) {
        self.chips = chips
        self.footer = footer
        self.steps = steps
        self.stepsRunning = stepsRunning
        self.noteIcons = noteIcons
        self.divider = divider
        self.emptyText = emptyText
    }

    /// The symbols a note row is drawn with (permission and question lines).
    public static let noteSymbols = [FardeskSymbol.permissionAllowed, FardeskSymbol.permissionDenied, FardeskSymbol.question]
}

extension AttachedFile.Kind {
    /// The kind of a file by its media type, for a message still on its way (its files have no stored path yet).
    public init(mediaType: String) {
        self = mediaType.hasPrefix("image/") ? .image : mediaType.hasPrefix("audio/") ? .audio : .file
    }

    /// The symbol of a file's chip below an own message.
    public var chipSymbol: String {
        switch self {
        case .image: "photo"
        case .audio: "waveform"
        case .file: "doc"
        }
    }

    /// The chips whose height a row needs: pictures are thumbnails, not chips.
    public static let chipSymbols = [Self.audio.chipSymbol, Self.file.chipSymbol]
}

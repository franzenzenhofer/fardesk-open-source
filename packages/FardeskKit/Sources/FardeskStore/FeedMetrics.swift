/// Every padding and spacing of a feed row, named once: the row views draw with these numbers and `RowMeasure` adds
/// up the same numbers, so a measured row and a drawn row cannot drift apart. No row uses a stack's default spacing.
public enum FeedMetrics {
    /// Insets in points, without a UI framework (the app turns them into its own type).
    public struct Insets: Equatable, Sendable {
        public let top: Double
        public let leading: Double
        public let bottom: Double
        public let trailing: Double

        public init(top: Double, leading: Double, bottom: Double, trailing: Double) {
            self.top = top
            self.leading = leading
            self.bottom = bottom
            self.trailing = trailing
        }

        public var vertical: Double { top + bottom }
        public var horizontal: Double { leading + trailing }
    }

    /// Around all rows of the feed.
    public static let feedPadding = 16.0
    /// Between two rows.
    public static let rowSpacing = 16.0

    /// The least room left of an own message: it never reaches the leading edge.
    public static let ownLeadingGap = 48.0
    /// Inside the blue box of an own message.
    public static let ownPadding = Insets(top: 9, leading: 14, bottom: 9, trailing: 14)
    /// Between the words, the files and the footer of an own message.
    public static let ownPartSpacing = 6.0
    /// The quote strip above the answer inside the blue box (#448): a bar, then at most two lines of the quoted words.
    public static let quoteBarWidth = 3.0
    public static let quoteBarSpacing = 8.0
    public static let quoteLineLimit = 2
    /// Between the quote strip and the answer under it.
    public static let quotePartSpacing = 6.0

    /// Inside the grey card of an answer.
    public static let cardPadding = Insets(top: 11, leading: 14, bottom: 11, trailing: 14)
    /// Between the parts of an answer (paragraphs, headings, tables).
    public static let answerPartSpacing = 8.0
    /// Above a heading, on top of the part spacing.
    public static let headingTopPadding = 4.0
    public static let tableColumnSpacing = 16.0
    /// Between two table rows, and between the header, the rule and the first row.
    public static let tableRowSpacing = 6.0
    /// Above and below a table.
    public static let tableVerticalPadding = 4.0

    /// Between two files below an own message.
    public static let fileSpacing = 8.0
    /// Inside a file chip.
    public static let chipPadding = Insets(top: 6, leading: 12, bottom: 6, trailing: 12)

    /// Between the symbol and the words of a steps line.
    public static let stepsIconSpacing = 8.0
    /// Between the symbol and the words of a note (what a label of the system puts there).
    public static let noteIconSpacing = 8.0

    /// The width the rows of a feed `width` wide are laid out in.
    public static func rowWidth(feedWidth width: Double) -> Double {
        width - 2 * feedPadding
    }

    /// The height of parts stacked with `spacing` between them; nothing for no parts.
    public static func stacked(_ heights: [Double], spacing: Double) -> Double {
        heights.isEmpty ? 0 : heights.reduce(0, +) + spacing * Double(heights.count - 1)
    }
}

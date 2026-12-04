/// The measured size of one feed row, for the width it was built for: the row's height on whole pixels, and the
/// heights of its parts (an own message: words, files, footer; an answer: each paragraph, heading and table).
///
/// A lazy SwiftUI stack takes no height hints, so the list does not read these today. They are proven equal to the
/// drawn rows (the app's debug size audit) and are for a precomputed list layout and the date header. The row being
/// read (`FeedAnchor`) is measured from the layout instead: the lazy stack places rows at its own estimates.
public struct RowSize: Equatable, Sendable {
    /// The width the row was laid out in (the feed's width without its padding).
    public let width: Double
    public let height: Double
    public let parts: [Double]

    public init(width: Double, height: Double, parts: [Double]) {
        self.width = width
        self.height = height
        self.parts = parts
    }
}

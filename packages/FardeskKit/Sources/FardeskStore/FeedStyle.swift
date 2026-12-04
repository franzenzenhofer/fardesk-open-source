/// What decides whether a built row can keep its size: the feed's width, the text size, bold text, the display scale
/// and what rows are measured with (the fonts and fixed parts of that style). The colour scheme is left out on
/// purpose: items carry no resolved colour.
public struct FeedStyle: Equatable, Sendable {
    /// Points; 0 while the feed has not been laid out yet.
    public var width: Double
    /// The position of the reader's text size in the system's list of sizes.
    public var textSize: Int
    public var boldText: Bool
    public var displayScale: Double
    /// Nil: rows are built without sizes (the fonts and parts of this style are not known yet).
    public var measure: RowMeasure?

    public init(width: Double, textSize: Int, boldText: Bool, displayScale: Double, measure: RowMeasure? = nil) {
        self.width = width
        self.textSize = textSize
        self.boldText = boldText
        self.displayScale = displayScale
        self.measure = measure
    }

    /// The same style without measuring: what a first screen is built with on the main actor.
    public var unmeasured: FeedStyle {
        var style = self
        style.measure = nil
        return style
    }

    /// The size of a row with `content` in this style; nil when it is not measured.
    func size(of content: FeedItem.Content, state: FeedItem.State) -> RowSize? {
        measure?.size(of: content, hasFooter: state.footer != nil, feedWidth: width)
    }
}

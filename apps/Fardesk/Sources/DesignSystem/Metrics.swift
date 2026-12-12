import SwiftUI

/// The pale grey fills of the app, one value each, so pills and boxes of one kind look alike.
enum Fill {
    /// A file chip, an inset box, a picture that is not drawn yet.
    static var chip: some ShapeStyle { HierarchicalShapeStyle.secondary.opacity(0.12) }
}

/// The grey box with rounded corners that holds text inside a card: a plan, a request's summary, a preview.
enum InsetBox {
    static let padding: CGFloat = 12
    static let radius: CGFloat = 12
    /// A box taller than this scrolls inside the card, so the card's buttons stay in reach.
    static let scrollingHeight: CGFloat = 320
}

extension View {
    /// The grey fill and the rounded corners of `InsetBox`, behind content that has its own padding.
    func insetBoxBackground() -> some View {
        background(Fill.chip, in: .rect(cornerRadius: InsetBox.radius))
    }

    /// Padded, as wide as the card, and on the grey of `InsetBox`.
    func insetBox() -> some View {
        padding(InsetBox.padding)
            .frame(maxWidth: .infinity, alignment: .leading)
            .insetBoxBackground()
    }
}

/// A row that stands in one line while it fits and scrolls sideways when it does not (the pictures and files above
/// the reply field).
struct HorizontalFit<Content: View>: View {
    @ViewBuilder let content: Content

    var body: some View {
        ViewThatFits(in: .horizontal) {
            content
            ScrollView(.horizontal) { content }.scrollIndicators(.hidden)
        }
    }
}

/// Sizes the app uses in many places.
enum Metrics {
    /// The smallest side of anything a finger taps (Apple's 44 pt).
    static let touchTarget: CGFloat = 44
}

import FardeskStore
import SwiftUI

/// Measures, once per style, what CoreText cannot: the line box of every text role (one line in each font variant,
/// and `FeedProbe.pitchLines` lines), a file chip per symbol, the footer under an own message, the steps line idle and
/// running, each note symbol, the table's rule and an empty text (`FeedProbe.parts`). Drawn hidden behind the feed,
/// in the feed's own environment, so the numbers are those of the real row views. The feed recreates it for each
/// style (`Key`), and it reports once every part was measured, and again when one changes.
struct FeedPartsProbe: View {
    /// What the readings depend on: the text size, bold text and the display scale (not the width).
    struct Key: Hashable {
        let textSize: Int
        let boldText: Bool
        let displayScale: Double

        init(_ style: FeedStyle) {
            textSize = style.textSize
            boldText = style.boldText
            displayScale = style.displayScale
        }
    }

    /// The last reading per style: a chat opened again in the same style is measured from its first build on.
    @MainActor static var known: [Key: FeedProbe.Reading] = [:]

    let onReading: (FeedProbe.Reading) -> Void
    @Environment(\.displayScale) private var displayScale
    @State private var sizes: [FeedProbe.Part: CGSize] = [:]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(FeedProbe.parts, id: \.self) { part in
                view(of: part)
                    .fixedSize()
                    .onGeometryChange(for: CGSize.self) { $0.size } action: { size in
                        sizes[part] = size
                        if let reading = FeedProbe.reading(sizes, scale: displayScale) { onReading(reading) }
                    }
            }
        }
        .hidden()
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    @ViewBuilder
    private func view(of part: FeedProbe.Part) -> some View {
        switch part {
        case .line(let role, let variant): Text(verbatim: "Ag").feedFont(role, variant)
        case .lines(let role): Text(verbatim: FeedProbe.manyLines).feedFont(role)
        case .chip(let symbol): AttachmentChip(name: "notes.txt", symbolName: symbol)
        case .footer: DeliveryFooterView(footer: DeliveryFooter(.transcript(sentAt: .now, gotIt: false)))
        case .steps: StepsLine(isRunning: false, text: "Read a file")
        case .stepsRunning: StepsLine(isRunning: true, text: "Read a file")
        case .note(let symbol, let twoLines): NoteLine(symbolName: symbol, text: twoLines ? "Ag\nAg" : "Ag")
        case .noteIcon(let symbol): Image(systemName: symbol).font(FeedFonts.font(.note))
        case .divider: Grid { Divider() }.frame(width: 40)
        case .emptyText: Text(AttributedString())
        }
    }
}

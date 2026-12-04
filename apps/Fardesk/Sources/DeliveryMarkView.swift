import FardeskStore
import SwiftUI

/// The footer under the user's own message, drawn only from `DeliveryFooter`: the time (or the words of a wait), then
/// one slot of fixed width for the mark, so nothing moves when the state changes. Grey dotted ring, still: queued, or held
/// on the computer until the owner answers its question.
/// Grey dotted ring, turning once a second: sending. One grey check: the computer has it. Two blue checks: Claude got
/// it. Failed: the slot stays empty and red "Not sent" stands where the time was; red is only for that
/// (docs/design/COLOUR-CODING.md). The Mac shows the same footer.
struct DeliveryFooterView: View {
    let footer: DeliveryFooter

    var body: some View {
        HStack(spacing: 4) {
            caption
            DeliveryMarkView(mark: footer.mark)
        }
        .font(.caption)
        .foregroundStyle(footer.isFailed ? StateColor.broken : StateColor.inactive)
    }

    @ViewBuilder private var caption: some View {
        switch footer.caption {
        case .time(let date): Text(date, format: .dateTime.hour().minute())
        // One line, cut at the end: a long computer name never wraps and never pushes the slot (320 pt screens).
        case .words(let words): Text(words).lineLimit(1).truncationMode(.tail)
        }
    }
}

/// The slot: every mark gets the same width (two overlapping checks are the widest), an empty one too.
struct DeliveryMarkView: View {
    let mark: DeliveryFooter.Mark
    @ScaledMetric(relativeTo: .caption) private var slotWidth: CGFloat = 20
    @ScaledMetric(relativeTo: .caption) private var slotHeight: CGFloat = 14

    var body: some View {
        glyph
            .frame(width: slotWidth, height: slotHeight)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(mark.accessibilityLabel)
            .accessibilityHidden(mark == .none || mark == .failed)
            .accessibilityIdentifier("delivery-mark")
    }

    @ViewBuilder private var glyph: some View {
        switch mark {
        case .none: Color.clear
        case .queued, .held, .kept: DottedRing().foregroundStyle(StateColor.inactive)
        case .sending: TurningRing().foregroundStyle(StateColor.inactive)
        case .computerHasIt: Checks(count: 1).foregroundStyle(StateColor.inactive)
        case .claudeGotIt: Checks(count: 2).foregroundStyle(StateColor.delivered)
        // The red "!" beside the bubble says it; the slot keeps its width and stays empty.
        case .failed: Color.clear
        }
    }
}

/// One or two check glyphs, the second overlapping the first.
private struct Checks: View {
    let count: Int

    var body: some View {
        HStack(spacing: -7) {
            ForEach(0..<count, id: \.self) { _ in Image(systemName: "checkmark") }
        }
        .font(.caption.weight(.semibold))
    }
}

/// Twelve dots on a circle, drawn (not a system spinner).
private struct DottedRing: View {
    @ScaledMetric(relativeTo: .caption) private var size: CGFloat = 11

    var body: some View {
        DottedRingShape().frame(width: size, height: size)
    }
}

private struct DottedRingShape: Shape {
    static let dots = 12

    func path(in rect: CGRect) -> Path {
        let radius = min(rect.width, rect.height) / 2
        let dot = radius * 0.34
        var path = Path()
        for index in 0..<Self.dots {
            let angle = Double(index) / Double(Self.dots) * 2 * .pi
            let centre = CGPoint(x: rect.midX + cos(angle) * (radius - dot / 2), y: rect.midY + sin(angle) * (radius - dot / 2))
            path.addEllipse(in: CGRect(x: centre.x - dot / 2, y: centre.y - dot / 2, width: dot, height: dot))
        }
        return path
    }
}

/// The dotted ring while the message goes out: one linear turn a second, for as long as it shows.
private struct TurningRing: View {
    @State private var turned = false

    var body: some View {
        DottedRing()
            .rotationEffect(.degrees(turned ? 360 : 0))
            .animation(Motion.turn, value: turned)
            .onAppear { turned = true }
    }
}

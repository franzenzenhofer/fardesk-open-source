import FardeskStore
import Observation
import SwiftUI

/// Debug proof that measured equals drawn (round 12, row 2.2): every row that carries a size (`FeedItem.size`)
/// reports the height it is drawn with, and a difference above one pixel is a miss, counted and recorded as a "ui"
/// event. UI tests read the counts like the tap clocks (`TapClockProbe`): `feed-size-checks` (rows checked) and
/// `feed-size-misses` (rows whose last drawn height missed). Nothing of it is in a Release build.
#if DEBUG
@MainActor
@Observable
final class FeedSizeAudit {
    static let shared = FeedSizeAudit()

    private(set) var checked = 0
    private(set) var misses = 0
    /// Per row and measured size: whether its last drawn height missed.
    @ObservationIgnored private var missed: [String: Bool] = [:]

    /// The probe's lines: identifier and value.
    var entries: [(id: String, value: Int)] {
        [("feed-size-checks", checked), ("feed-size-misses", misses)]
    }

    func check(_ item: FeedItem, drawn: Double, scale: Double, model: AppModel) {
        guard let size = item.size else { return }
        let key = "\(item.id) \(size.width) \(size.height)"
        let misses = abs(drawn - size.height) > 1 / max(scale, 1) + 0.001
        let before = missed.updateValue(misses, forKey: key)
        if before == nil { checked += 1 }
        guard before != misses else { return }
        if misses {
            self.misses += 1
            model.recordEvent("ui", "feed.size: \(Self.kind(item)) row \(size.width) pt wide measured \(size.height) pt, drawn \(drawn) pt")
        } else if before == true {
            self.misses -= 1
        }
    }

    private static func kind(_ item: FeedItem) -> String {
        switch item.content {
        case .own: "own"
        case .answer: "answer"
        case .steps: "steps"
        case .note: "note"
        case .pending: "pending"
        }
    }
}
#endif

/// Hands a measured row's drawn height to the size audit, while the rows on screen were measured for the feed's
/// current style (`active`: during a rotation or a text size change the rows are drawn before they are measured
/// again). A Debug build only; in a Release build the row is left as it is.
struct RowSizeCheck: ViewModifier {
    let item: FeedItem
    let active: Bool

    func body(content: Content) -> some View {
        #if DEBUG
        content.modifier(RowSizeReport(item: item, active: active))
        #else
        content
        #endif
    }
}

#if DEBUG
/// The drawn height of one row, checked when it changes and when the row's size or the audit's state does.
private struct RowSizeReport: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(\.displayScale) private var displayScale
    let item: FeedItem
    let active: Bool
    @State private var drawn: Double?

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: Double.self) { Double($0.size.height) } action: { drawn = $0; check() }
            .onChange(of: active) { check() }
            .onChange(of: item.size) { check() }
    }

    private func check() {
        guard active, let drawn else { return }
        FeedSizeAudit.shared.check(item, drawn: drawn, scale: displayScale, model: model)
    }
}
#endif

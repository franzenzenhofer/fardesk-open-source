import FardeskStore
import SwiftUI

/// A list row that only opens a screen (the Coordinator, one machine's "Older chats"): a title, an optional icon
/// with the state badge on its corner, a chevron. Tagged with its route like every session row, so tapping selects it.
struct ListLinkRow: View {
    let title: String
    let route: Route
    let identifier: String
    var symbol: String?
    var badge: SessionBadge?
    var titleColour = Color.primary

    var body: some View {
        HStack(spacing: 12) {
            if let symbol {
                Image(systemName: symbol)
                    .font(.title3)
                    .foregroundStyle(.tint)
                    .stateBadgeCorner(badge, size: 16, offset: 5)
            }
            Text(title).font(.body).foregroundStyle(titleColour)
            Spacer(minLength: 8)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
        }
        .frame(minHeight: Metrics.touchTarget)
        .contentShape(.rect)
        .tag(route)
        .accessibilityElement(children: .combine)
        .accessibilityValue(badge.map { _ in "New answer" } ?? "")
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier(identifier)
    }
}

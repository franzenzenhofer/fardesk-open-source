import FardeskStore
import SwiftUI

/// The small "dot + status" shown wherever a machine's connection state appears.
struct MachineStatusBadge: View {
    let presentation: MachinePresentation
    /// The list header (STATES.md M1): a fully online machine shows its green dot and no word.
    var onlineWord = true

    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "circle.fill")
                .font(.caption2)
                .foregroundStyle(StateColor.color(presentation.state))
            if let word = presentation.headerWord ?? (onlineWord ? presentation.statusLabel : nil) {
                Text(word)
                    .font(.subheadline)
                    .foregroundStyle(presentation.state == .needsYou ? StateColor.needsYou : Color.secondary)
            }
        }
        .accessibilityElement(children: .combine)
    }
}

import FardeskStore
import SwiftUI

/// "Load earlier messages": underlined so it reads as something to tap, with a small spinner while the page loads.
/// The feed also starts it by itself when the owner's scroll rests with it in sight (`FeedEarlierLoad`).
struct LoadEarlierButton: View {
    let isLoading: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            SpinnerBeside(isBusy: isLoading, size: .small, spacing: 8) {
                Text(isLoading ? "Loading earlier messages" : "Load earlier messages").underline()
            }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.primary)
            .frame(maxWidth: .infinity, minHeight: FeedEarlierLoad.buttonHeight)
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .disabled(isLoading)
        .accessibilityIdentifier("load-earlier")
    }
}

/// The line between the rows that just arrived and the ones that were there: "12 earlier messages loaded".
struct EarlierRowsMark: View {
    let label: String

    var body: some View {
        HStack(spacing: 8) {
            line
            Text(label).font(.footnote).foregroundStyle(.secondary).fixedSize()
            line
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("earlier-loaded")
    }

    private var line: some View { Rectangle().fill(.separator).frame(height: 1) }
}

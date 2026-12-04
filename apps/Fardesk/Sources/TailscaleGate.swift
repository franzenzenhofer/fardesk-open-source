import FardeskStore
import SwiftUI

/// Tailscale is mandatory: every pairing screen shows its content only while this device is on Tailscale. The layout is the
/// same in every state: one state line on top, then the area below it, which holds the content (Tailscale on) or the plain
/// words and the "Check again" button (Tailscale off). The check is the one `AppModel.pair(link:)` uses
/// (`AppModel.isOnTailscale`); it runs when the screen appears, when the app returns to the foreground and on "Check again".
struct TailscaleGate<Content: View>: View {
    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    @State private var isOn: Bool?
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: 12) {
            switch isOn {
            case .some(true):
                PairingStateLine(text: TailscaleRequirement.onLine, symbol: "checkmark.circle.fill", identifier: "tailscale-on")
                content()
            case .some(false):
                PairingStateLine(text: TailscaleRequirement.offLine, symbol: "network.slash", identifier: "tailscale-off")
                PairingNextStep(text: TailscaleRequirement.offMessage, buttonTitle: "Check again", identifier: "tailscale-recheck", action: recheck)
            case .none:
                Color.clear
            }
        }
        .onAppear(perform: recheck)
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { recheck() }
        }
    }

    private func recheck() { isOn = model.isOnTailscale }
}

/// The one state line of a pairing screen: a symbol and a few plain words, in the same place in every state.
struct PairingStateLine: View {
    let text: String
    let symbol: String
    let identifier: String

    var body: some View {
        Label(text, systemImage: symbol)
            .font(.body.weight(.semibold))
            .multilineTextAlignment(.center)
            .accessibilityIdentifier(identifier)
    }
}

/// What to do next, below the state line: a sentence and one normal button (no box around it).
struct PairingNextStep: View {
    let text: String
    let buttonTitle: String
    let identifier: String
    let action: () -> Void

    var body: some View {
        VStack(spacing: 12) {
            Text(text).font(.body).multilineTextAlignment(.center).fixedSize(horizontal: false, vertical: true)
            Button(buttonTitle, action: action)
                .buttonStyle(.fardeskPrimary)
                .accessibilityIdentifier(identifier)
        }
        .frame(maxWidth: .infinity)
    }
}

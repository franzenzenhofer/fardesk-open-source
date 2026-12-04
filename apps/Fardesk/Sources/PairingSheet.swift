import FardeskStore
import SwiftUI

/// The sheet behind "Add machine" (Settings) and "Pair again" (the reason sheet). `PairingSurface` decides what it holds:
/// on the iPhone and iPad the same scanner screen as onboarding (no paste-link, ticket #103); on the Mac, which has no
/// camera, the pasted link. Both sit behind the Tailscale gate, and `AppModel.pair(link:)` refuses without Tailscale as well.
struct PairingSheet: View {
    /// `.automatic`: the scanner where there is a camera, else the link. `.link`: the link, chosen on a device without a camera.
    enum Way { case automatic, link }

    @Environment(\.dismiss) private var dismiss
    var way = Way.automatic

    var body: some View {
        NavigationStack {
            surface
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
        .accessibilityIdentifier("pairing-sheet")
    }

    @ViewBuilder
    private var surface: some View {
        #if os(iOS)
        if way == .link {
            PastedLinkPairing(dismiss: { dismiss() }).navigationTitle("Pairing Link")
        } else {
            ScanPairingPanel(inSheet: { dismiss() })
                .padding(.horizontal, 24)
                .padding(.vertical, 12)
                .navigationTitle("Pair a machine")
                .navigationBarTitleDisplayMode(.inline)
        }
        #else
        PastedLinkPairing(dismiss: { dismiss() })
            .navigationTitle("Pairing Link")
            .frame(minWidth: 420, minHeight: 240)
        #endif
    }
}

/// The way in without a camera: a pasted link.
private struct PastedLinkPairing: View {
    @Environment(AppModel.self) private var model
    let dismiss: () -> Void
    @State private var link = ""
    @State private var isPairing = false
    @State private var failure: String?

    var body: some View {
        TailscaleGate { form }
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(isPairing ? "Pairing..." : "Pair", action: pair).disabled(link.isEmpty || isPairing)
                }
            }
    }

    private var form: some View {
        Form {
            Section {
                TextField("fardesk://pair?...", text: $link, axis: .vertical)
                    .lineLimit(3...6)
                    .autocorrectionDisabled()
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
            } footer: {
                if isPairing {
                    Label("Checking the link with \(model.hubDisplayName)...", systemImage: "hourglass").font(.body)
                } else if let error = failure {
                    Text(error).font(.body).foregroundStyle(StateColor.broken)
                }
            }
        }
        .formStyle(.grouped)
    }

    /// The sheet closes only when this very attempt paired; a failure stays on screen with its text.
    private func pair() {
        let entered = link
        isPairing = true
        failure = nil
        Task {
            let outcome = await PairingOutcome.run(link: entered, on: model)
            isPairing = false
            failure = outcome.failure
            if outcome == .paired { dismiss() }
        }
    }
}

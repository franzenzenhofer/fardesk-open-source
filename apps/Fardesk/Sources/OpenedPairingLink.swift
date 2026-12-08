import FardeskStore
import SwiftUI

/// A `fardesk://pair?...` link opened from outside (the system Camera's "Open in Fardesk", Messages, a note) goes the
/// same way as a scanned code: `PairingOutcome.run`, which refuses without Tailscale. A failure is shown in an alert.
private struct OpenedPairingLink: ViewModifier {
    static let scheme = "fardesk"

    let model: AppModel
    @State private var failure: String?

    func body(content: Content) -> some View {
        content
            .onOpenURL { url in
                guard url.scheme == Self.scheme else { return }
                Task {
                    let outcome = await PairingOutcome.run(link: url.absoluteString, on: model)
                    failure = outcome.failure
                }
            }
            .alert("Pairing failed", isPresented: Binding(get: { failure != nil }, set: { if !$0 { failure = nil } })) {
                Button("OK") { failure = nil }
            } message: {
                Text(failure ?? "")
            }
    }
}

extension View {
    func opensPairingLinks(on model: AppModel) -> some View {
        modifier(OpenedPairingLink(model: model))
    }
}

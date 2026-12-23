import FardeskStore
import SwiftUI

/// A `fardesk://` link opened from outside. `fardesk://pair?...` (the system Camera's "Open in Fardesk", Messages, a note)
/// goes the same way as a scanned code: `PairingOutcome.run`, which refuses without Tailscale; a failure is shown in an
/// alert. `fardesk://chat/...` opens that chat.
private struct OpenedLink: ViewModifier {
    let services: AppServices
    @State private var failure: String?

    func body(content: Content) -> some View {
        content
            .onOpenURL { url in
                switch AppLink(url) {
                case .pair: Task { failure = await PairingOutcome.run(link: url.absoluteString, on: services.model).failure }
                case .chat: services.coordinator.open(url, in: services.model)
                case nil: return
                }
            }
            .alert("Pairing failed", isPresented: $failure.isPresent()) {
                Button("OK") { failure = nil }
            } message: {
                Text(failure ?? "")
            }
    }
}

/// A tap on a chat's link in an answer of the Coordinator opens that chat here; every other link goes to the system.
private struct TappedChatLink: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator

    func body(content: Content) -> some View {
        content.environment(\.openURL, OpenURLAction { url in
            guard case .chat? = AppLink(url) else { return .systemAction }
            coordinator.open(url, in: model)
            return .handled
        })
    }
}

extension SessionCoordinator {
    /// Opens the chat the link names; a computer this app does not have is said in words.
    fileprivate func open(_ link: URL, in model: AppModel) {
        guard let chat = model.chat(linkedBy: link) else {
            return model.tell("This link names a computer that is not in your list", failed: true, in: route == .coordinator ? model.coordinatorRef.map(NoticeScope.session) ?? .list : .list)
        }
        selection = chat
    }
}

extension View {
    func opensLinks(on services: AppServices) -> some View { modifier(OpenedLink(services: services)) }
    func opensTappedChatLinks() -> some View { modifier(TappedChatLink()) }
}

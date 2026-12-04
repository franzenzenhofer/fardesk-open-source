import FardeskModels
import FardeskStore
import SwiftUI

/// A stopped chat whose "Start fresh" waits for its confirmation.
struct StartFreshTarget: Equatable {
    let ref: SessionRef
    let session: SessionSummary
}

/// "Start fresh" asks once before it creates a chat (#224: one tap in the Actions menu made an empty chat on the
/// computer). Attached once at the top of the screen, like the End chat confirmation: a menu item cannot hold a dialog.
struct StartFreshConfirmation: ViewModifier {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator

    func body(content: Content) -> some View {
        content.confirmationDialog(
            ChatActionWords.startFreshQuestion,
            isPresented: Binding(
                get: { coordinator.startFreshTarget != nil },
                set: { if !$0 { coordinator.startFreshTarget = nil } }
            ),
            titleVisibility: .visible
        ) {
            Button(ChatActionWords.startFresh) { start() }
                .accessibilityIdentifier("confirm-start-fresh")
            Button("Cancel", role: .cancel) { coordinator.startFreshTarget = nil }
        }
    }

    private func start() {
        guard let target = coordinator.startFreshTarget else { return }
        coordinator.startFreshTarget = nil
        coordinator.selection = model.startFresh(from: target.session, on: target.ref.machineID)
    }
}

extension View {
    func confirmsStartFresh() -> some View { modifier(StartFreshConfirmation()) }
}

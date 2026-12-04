import FardeskStore
import SwiftUI

/// The last group of Settings: one destructive row. Resetting signs this device out of every machine (which is all that
/// deleting the pairings did) and also forgets the settings and cached chats, so one row and one question cover both.
struct DangerZone: View {
    @Environment(AppModel.self) private var model
    @State private var confirmsReset = false
    /// True from the confirmation until the call returns; the button stays off meanwhile.
    @State private var isWorking = false

    var body: some View {
        Section {
            Button("Reset Fardesk", role: .destructive) { confirmsReset = true }
                .disabledInDemo(.logOut)
                .disabled(isWorking)
                .accessibilityIdentifier("settings-reset")
            if isWorking {
                SpinnerLine("Working...")
            }
        } footer: {
            SettingsFooter("Signs this device out of every machine and deletes its settings and cached chats. Your computers stay unchanged.")
        }
        .confirmationDialog("Reset Fardesk?", isPresented: $confirmsReset, titleVisibility: .visible) {
            Button("Reset Fardesk", role: .destructive) {
                let token = AppServices.shared.apnsToken
                run {
                    await AppServices.shared.stopRelay()
                    await model.resetFardesk(apnsToken: token, settings: .ofThisApp())
                }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This device signs out of every machine and deletes all settings and cached chats. Fardesk starts as new. Pair again to use your machines.")
        }
    }

    private func run(_ call: @escaping @MainActor () async -> Void) {
        guard !isWorking else { return }
        isWorking = true
        Task {
            await BiometricGate.run(.wipe, call)
            isWorking = false
        }
    }
}

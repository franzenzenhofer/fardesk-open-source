import FardeskModels
import FardeskStore
import SwiftUI

/// Settings > Notifications: what notifies and the chats that were muted. Pausing is the bell on the list (one place).
struct NotificationsSettings: View {
    var body: some View {
        List {
            NotificationsSection()
            #if os(iOS)
            RelaySection()
            #endif
            MutedChatsSection()
        }
        .settingsTitle("Notifications")
    }
}

/// Chats that were muted on any machine, each with a way to unmute it.
private struct MutedChatsSection: View {
    @Environment(AppModel.self) private var model

    /// Chats that left the list on tap, before the machine has answered; they return when it refuses.
    @State private var unmuted = OptimisticRemoval<SessionRef>()

    var body: some View {
        let muted = model.state.mutedChats
        let items = muted.filter { !unmuted.isRemoved($0.ref) }
        Section {
            if let failure = unmuted.failure { Text(failure.text).font(.body).accessibilityIdentifier("unmute-failed") }
            if items.isEmpty {
                Text("No muted chats.").font(.body).foregroundStyle(.secondary)
            }
            ForEach(items) { item in
                SettingsActionRow(title: item.title, detail: item.machine, action: "Unmute") { unmute(item) }
            }
        } header: {
            Text("Muted chats")
        } footer: {
            SettingsFooter("Muted chats send no notifications.")
        }
        .haptic(Haptics.actionChosen, trigger: unmuted.taps)
        // A chat that the machines now report as unmuted no longer needs its hiding mark.
        .onChange(of: muted.map(\.ref)) { _, still in unmuted.keep(only: Set(still)) }
    }

    private func unmute(_ item: MutedChat) {
        let refusal = RowRefusal.sentence(machine: item.machine, didNot: "unmute \"\(item.title)\"")
        $unmuted.remove(item.ref, refusal: refusal) { await model.mute(false, item.ref) }
    }
}

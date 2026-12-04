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

    private struct Muted: Identifiable {
        let ref: SessionRef
        let title: String
        let machine: String
        var id: SessionRef { ref }
    }

    /// Chats that left the list on tap, before the machine has answered; they return when it refuses.
    @State private var unmuted: Set<SessionRef> = []
    @State private var failure: String?
    @State private var tapCount = 0

    private var muted: [Muted] {
        model.state.machines.flatMap { machine in
            machine.sessions.filter { $0.muted && !unmuted.contains(SessionRef(machineID: machine.id, sessionID: $0.id)) }.map {
                Muted(ref: SessionRef(machineID: machine.id, sessionID: $0.id), title: $0.title, machine: machine.shownName)
            }
        }
    }

    var body: some View {
        let items = muted
        Section {
            if let failure { Text(failure).font(.body).accessibilityIdentifier("unmute-failed") }
            if items.isEmpty {
                Text("No muted chats.").font(.body).foregroundStyle(.secondary)
            }
            ForEach(items) { item in
                HStack {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(item.title).lineLimit(2)
                        Text(item.machine).font(.body).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Button("Unmute") { unmute(item) }
                        .buttonStyle(.borderless)
                        .foregroundStyle(.primary)
                        .underline()
                        .disabledInDemo(.sessionActions)
                }
            }
        } header: {
            Text("Muted chats")
        } footer: {
            SettingsFooter("Muted chats send no notifications.")
        }
        .haptic(Haptics.actionChosen, trigger: tapCount)
        .onChange(of: model.state.machines.flatMap { $0.sessions.filter(\.muted).map(\.id) }) { prune() }
    }

    private func unmute(_ item: Muted) {
        guard !unmuted.contains(item.ref) else { return }
        failure = nil
        tapCount += 1
        _ = withAnimation(Motion.state) { unmuted.insert(item.ref) }
        Task {
            let done = await model.mute(false, item.ref)
            withAnimation(Motion.state) {
                if !done {
                    unmuted.remove(item.ref)
                    failure = "\"\(item.title)\" could not be unmuted."
                }
            }
        }
    }

    /// A chat that the machines now report as unmuted no longer needs its hiding mark.
    private func prune() {
        let stillMuted = Set(model.state.machines.flatMap { machine in
            machine.sessions.filter(\.muted).map { SessionRef(machineID: machine.id, sessionID: $0.id) }
        })
        unmuted.formIntersection(stillMuted)
    }
}

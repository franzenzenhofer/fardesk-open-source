import FardeskModels
import FardeskStore
import SwiftUI

/// Settings > Hidden chats: stopped chats that were removed from the list, per machine, each with Restore.
struct HiddenChatsView: View {
    @Environment(AppModel.self) private var model
    @State private var hidden: [UUID: [HiddenSession]] = [:]
    /// Machines that did not answer: their hidden chats are unknown, which is not "none".
    @State private var unanswered: Set<UUID> = []
    @State private var isLoading = true
    /// Chats that left on Restore, before the machine has answered; they return when it refuses.
    @State private var restored = OptimisticRemoval<SessionRef>()

    var body: some View {
        List {
            if let failure = restored.failure {
                Text(failure.text).font(.body).accessibilityIdentifier("hidden-restore-failed")
            }
            if isLoading && hidden.isEmpty {
                SpinnerLine("Reading hidden chats...")
            } else if unanswered.isEmpty, hidden.keys.allSatisfy({ shown(on: $0).isEmpty }) {
                Text("No hidden chats.").font(.body).foregroundStyle(.secondary)
            }
            ForEach(model.state.machines.filter { unanswered.contains($0.id) }) { machine in
                Text("Could not read the hidden chats of \(machine.shownName).").font(.body)
            }
            ForEach(model.state.machines) { machine in
                let chats = shown(on: machine.id)
                if !chats.isEmpty {
                    Section(machine.shownName) {
                        ForEach(chats) { chat in row(chat, on: machine) }
                    }
                }
            }
        }
        .settingsTitle("Hidden chats")
        .task { await load() }
        .haptic(Haptics.actionChosen, trigger: restored.taps)
    }

    private func shown(on machineID: UUID) -> [HiddenSession] {
        (hidden[machineID] ?? []).filter { !restored.isRemoved(SessionRef(machineID: machineID, sessionID: $0.id)) }
    }

    private func row(_ chat: HiddenSession, on machine: MachineState) -> some View {
        SettingsActionRow(title: chat.title, detail: RelativeTimeFormat.sentence(from: chat.updatedAt, to: Date()), action: "Restore") {
            restore(chat, on: machine)
        }
    }

    /// The row leaves at once; the machine is told after, and the row returns with a line when it refuses.
    private func restore(_ chat: HiddenSession, on machine: MachineState) {
        let ref = SessionRef(machineID: machine.id, sessionID: chat.id)
        let refusal = RowRefusal.sentence(machine: machine.shownName, didNot: "bring back \"\(chat.title)\"")
        $restored.remove(ref, refusal: refusal) { await model.unhide(ref) }
    }

    /// Each machine answers on its own; a slow one never holds the others back.
    private func load() async {
        isLoading = true
        let ids = model.state.machines.map(\.id)
        await withTaskGroup(of: (UUID, [HiddenSession]?).self) { group in
            for id in ids { group.addTask { (id, await model.hiddenSessions(on: id)) } }
            for await (id, chats) in group {
                hidden[id] = chats ?? []
                if chats == nil { unanswered.insert(id) } else { unanswered.remove(id) }
            }
        }
        isLoading = false
    }
}

/// A row of a settings list with one action at its end: a title, a grey second line, and an underlined button (Restore
/// a hidden chat, Unmute a muted one, Revoke a device). The button is spoken with its row's title, so VoiceOver names
/// exactly what it does. Off in the demo like every session action.
struct SettingsActionRow: View {
    let title: String
    let detail: String
    let action: String
    let perform: () -> Void

    var body: some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(title).lineLimit(2)
                Text(detail).font(.body).foregroundStyle(.secondary)
            }
            Spacer()
            Button(action, action: perform)
                .buttonStyle(.borderless)
                .foregroundStyle(.primary)
                .underline()
                .accessibilityLabel("\(action) \(title)")
                .disabledInDemo(.sessionActions)
        }
    }
}

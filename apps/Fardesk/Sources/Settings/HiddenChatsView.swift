import FardeskModels
import FardeskStore
import SwiftUI

/// Settings > Hidden chats: stopped chats that were removed from the list, per machine, each with Restore.
struct HiddenChatsView: View {
    @Environment(AppModel.self) private var model
    @State private var hidden: [UUID: [HiddenSession]] = [:]
    @State private var isLoading = true
    @State private var failure: String?
    @State private var restoredCount = 0

    var body: some View {
        List {
            if let failure {
                Text(failure).font(.body).accessibilityIdentifier("hidden-restore-failed")
            }
            if isLoading && hidden.isEmpty {
                SpinnerLine("Reading hidden chats...")
            } else if hidden.values.allSatisfy(\.isEmpty) {
                Text("No hidden chats.").font(.body).foregroundStyle(.secondary)
            }
            ForEach(model.state.machines) { machine in
                if let chats = hidden[machine.id], !chats.isEmpty {
                    Section(machine.shownName) {
                        ForEach(chats) { chat in row(chat, on: machine.id) }
                    }
                }
            }
        }
        .settingsTitle("Hidden chats")
        .task { await load() }
        .haptic(Haptics.actionChosen, trigger: restoredCount)
    }

    private func row(_ chat: HiddenSession, on machineID: UUID) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 2) {
                Text(chat.title).lineLimit(2)
                Text(RelativeTimeFormat.sentence(from: chat.updatedAt, to: Date()))
                    .font(.body)
                    .foregroundStyle(.secondary)
            }
            Spacer()
            Button("Restore") { restore(chat, on: machineID) }
                .buttonStyle(.borderless)
                .foregroundStyle(.primary)
                .underline()
                .disabledInDemo(.sessionActions)
        }
    }

    /// The row leaves at once; the machine is told after, and the row returns with a line when it refuses.
    private func restore(_ chat: HiddenSession, on machineID: UUID) {
        guard let index = hidden[machineID]?.firstIndex(where: { $0.id == chat.id }) else { return }
        failure = nil
        restoredCount += 1
        withAnimation(Motion.state) { _ = hidden[machineID]?.remove(at: index) }
        Task {
            if await model.unhide(SessionRef(machineID: machineID, sessionID: chat.id)) { return }
            withAnimation(Motion.state) {
                var chats = hidden[machineID] ?? []
                chats.insert(chat, at: min(index, chats.count))
                hidden[machineID] = chats
                failure = "\"\(chat.title)\" could not be brought back."
            }
        }
    }

    /// Each machine answers on its own; a slow one never holds the others back.
    private func load() async {
        isLoading = true
        let ids = model.state.machines.map(\.id)
        await withTaskGroup(of: (UUID, [HiddenSession]).self) { group in
            for id in ids { group.addTask { (id, await model.hiddenSessions(on: id)) } }
            for await (id, chats) in group { hidden[id] = chats }
        }
        isLoading = false
    }
}

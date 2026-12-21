import FardeskModels
import FardeskStore
import SwiftUI

/// The screen of a chat the app has no summary for (#224): never a bare "Chat not found". It waits a moment with the
/// shared spinner (a chat just created or just moved to its computer's id is listed a moment later), then says why,
/// with Try again and Close.
struct ChatMissingView: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    let ref: SessionRef
    @State private var since = Date()

    var body: some View {
        TimelineView(.periodic(from: since, by: 1)) { context in
            let machine = try? model.state.machine(id: ref.machineID)
            switch ChatMissing.phase(waited: context.date.timeIntervalSince(since), machineName: machine?.shownName, online: machine?.isOnline ?? false) {
            case .waiting(let text):
                SpinnerLine(text)
            case .missing(let reason):
                VStack(alignment: .leading, spacing: 12) {
                    Text(reason).font(.body).fixedSize(horizontal: false, vertical: true)
                        .accessibilityIdentifier("chat-missing-reason")
                    RepairButton(target: .missingChat(ref), look: .full)
                    CardStack(rows: CardFace.stack(answers: CardButton.newChat(ChatMissing.actions), waysOn: []), ref: ref) { kind in
                        if case .newChat(let action) = kind { perform(action) }
                    }
                }
            }
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("chat-missing")
        .task(id: since) {
            await model.refresh(machine: ref.machineID)
            await model.openSession(ref)
        }
    }

    private func perform(_ action: NewChatFailureAction) {
        if action == .tryAgain { since = Date() } else { coordinator.selection = nil }
    }
}

import FardeskModels
import FardeskStore
import SwiftUI

/// The one busy-button pattern: marked busy at once, kept off until the work is over (so two taps never start two work
/// runs), one haptic per tap. "Fix it", "Load again" and "Take over" are all this.
struct BusyChoiceButton: View {
    let title: String
    var busyTitle: String?
    var prominence = FardeskButtonRole.secondary
    var feedback: @MainActor () -> Void = Haptics.actionChosen
    let perform: () async -> Void
    @State private var isRunning = false
    @State private var taps = 0

    var body: some View {
        CardChoiceButton(text: isRunning ? busyTitle ?? title : title, isBusy: isRunning, role: prominence) { run() }
            .disabled(isRunning)
            .haptic(feedback, trigger: taps)
    }

    private func run() {
        guard !isRunning else { return }
        isRunning = true
        taps += 1
        Task {
            await perform()
            isRunning = false
        }
    }
}

/// "Fix it" on a card, a full button wherever it stands (owner, 2026-12-02; where and in which look is `CardFace`): it
/// starts a fresh Claude that gets the stuck chat going again (`AppModel.fixIt`) and opens it once it exists; busy until
/// then; off in the demo like every session action. The same action as the Actions menu entry.
/// "Dismiss" on the card of a wait at the computer (#260, where and in which look is `CardFace`): the owner says "I
/// know, leave it" for this one wait, for every device. Nothing reaches the dialog at the computer and the chat is not
/// muted; the card turns quiet at once and comes back as it was when the computer refuses. Off in the demo like every
/// session action.
struct DismissWaitButton: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    let button: CardButton

    var body: some View {
        BusyChoiceButton(title: button.title, prominence: FardeskButtonRole(button.role)) { await model.dismissAttention(ref) }
            .disabledInDemo(.sessionActions)
            .accessibilityIdentifier(button.identifier)
    }
}

/// The same Dismiss directly under the line of a list row (#260): a chip of at least 44 pt, not the full-width button
/// of a card, so the row keeps its look. A tap dismisses, it never opens the chat.
struct RowDismissButton: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    @State private var isRunning = false
    @State private var taps = 0

    var body: some View {
        Button(CardWords.dismiss) {
            guard !isRunning else { return }
            isRunning = true
            taps += 1
            Task {
                await model.dismissAttention(ref)
                isRunning = false
            }
        }
        .buttonStyle(FardeskButtonStyle(role: .chip))
        .disabled(isRunning)
        .haptic(Haptics.actionChosen, trigger: taps)
        .disabledInDemo(.sessionActions)
        .accessibilityIdentifier("row-dismiss-\(ref.sessionID)")
    }
}

struct FixItButton: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    let ref: SessionRef
    let button: CardButton

    var body: some View {
        BusyChoiceButton(title: button.title, busyTitle: button.busyTitle, prominence: FardeskButtonRole(button.role)) {
            let opened = await model.fixIt(ref)
            coordinator.selection = opened ?? coordinator.selection
        }
        .disabledInDemo(.sessionActions)
        .accessibilityIdentifier(button.identifier)
    }
}

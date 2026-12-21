import FardeskModels
import FardeskStore
import SwiftUI

/// A button whose work runs on: marked busy at once, kept off until the work is over (so two taps never start two work
/// runs), one haptic per tap (`BusyRun`). The label is drawn from whether it runs; the caller gives the button style.
struct BusyButton<Label: View>: View {
    var feedback: @MainActor () -> Void = Haptics.actionChosen
    let perform: @MainActor () async -> Void
    @ViewBuilder let label: (_ isRunning: Bool) -> Label
    @State private var busy = BusyRun()

    var body: some View {
        Button { $busy.run(perform) } label: { label(busy.isRunning) }
            .disabled(busy.isRunning)
            .haptic(feedback, trigger: busy.taps)
    }
}

/// The busy button of a card: "Fix it", "Load again" and "Take over" are all this.
struct BusyChoiceButton: View {
    let title: String
    var busyTitle: String?
    var prominence = FardeskButtonRole.secondary
    var feedback: @MainActor () -> Void = Haptics.actionChosen
    let perform: @MainActor () async -> Void

    var body: some View {
        BusyButton(feedback: feedback, perform: perform) { isRunning in
            ChoiceLabel(text: isRunning ? busyTitle ?? title : title, isBusy: isRunning)
        }
        .buttonStyle(FardeskButtonStyle(role: prominence))
    }
}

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

    var body: some View {
        BusyButton(perform: { await model.dismissAttention(ref) }) { _ in Text(CardWords.dismiss) }
            .buttonStyle(FardeskButtonStyle(role: .chip))
            .disabledInDemo(.sessionActions)
            .accessibilityIdentifier("row-dismiss-\(ref.sessionID)")
    }
}

/// "Fix it" on a card, a full button wherever it stands (owner, 2026-12-02; where and in which look is `CardFace`): it
/// starts the repair of the chat (`AppModel.fixIt`, the same as the Actions menu entry) and the card shows its progress
/// and result in place of the button (#566); nothing else opens. Off in the demo like every session action.
struct FixItButton: View {
    @Environment(AppModel.self) private var model
    /// Inside the chat its repair shows once, under the cards (`ChatRepairRow`); in the list it shows on the card.
    @Environment(\.noticeScope) private var noticeScope
    let ref: SessionRef
    let button: CardButton

    var body: some View {
        if model.repairRun(for: .chat(ref)) != nil {
            if noticeScope != .session(ref) { RepairStatusView(target: .chat(ref)) }
        } else {
            Button { model.fixIt(ref) } label: { ChoiceLabel(text: button.title, isBusy: false, symbol: nil) }
                .buttonStyle(FardeskButtonStyle(role: FardeskButtonRole(button.role)))
                .disabledInDemo(.sessionActions)
                .accessibilityIdentifier(button.identifier)
        }
    }
}

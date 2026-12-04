import FardeskModels
import FardeskStore
import SwiftUI

/// The card for a question, permission or plan that was handed off to the computer: it names what the dialog asks and,
/// when the daemon can type into that terminal, answers it from here. A chat that can be taken over has its one Take
/// over button in the bottom area, not here. In the one card frame (`CardFrame`).
struct TerminalRequestCard: View {
    @Environment(AppModel.self) private var model
    let presentation: TerminalRequestPresentation
    let ref: SessionRef
    let session: SessionSummary
    @State private var gate = PendingChoice()

    var body: some View {
        CardFrame(face: .terminal(presentation, session: session, dismissable: model.dismissesWaits(on: ref.machineID)), ref: ref, gate: gate, perform: send) {
            if let plan = presentation.plan {
                Text(CardWords.readyToCode).font(.headline)
                PlanText(plan: plan.plan)
            } else if let details = presentation.details {
                QuestionDetailsView(details: details) { option in optionRow(option) }
            } else {
                Text(presentation.text)
                    .font(presentation.isPermission ? .system(.body, design: .monospaced) : .body)
                    .textSelection(.enabled)
                ForEach(presentation.options, id: \.self) { option in optionRow(option) }
            }
        }
        .disabledInDemo(.sessionActions)
    }

    /// An option of a question: a button when the daemon can type it, else words to read.
    @ViewBuilder
    private func optionRow(_ option: String) -> some View {
        if presentation.choices.contains(.option(option)) {
            CardChoiceButton(text: option, isBusy: gate.isChosen(option)) { send(.option(option)) }
        } else {
            Text(option).font(.body.weight(.semibold))
        }
    }

    private func send(_ kind: CardButton.Kind) {
        $gate.send(kind, requestID: presentation.requestID, in: ref, model: model)
    }
}

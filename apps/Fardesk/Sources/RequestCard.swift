import FardeskModels
import FardeskStore
import SwiftUI

/// The sticky card above the composer for a pending permission, plan, question or dialog (mockup 03), in the one card
/// frame (`CardFrame`).
struct RequestCard: View {
    @Environment(AppModel.self) private var model
    let activity: Activity
    let ref: SessionRef
    @State private var pendingAllow: PermissionDecision?
    @State private var gate = PendingChoice()

    var body: some View {
        Group {
            switch activity {
            case .permission(let permission): permissionCard(permission)
            case .question(let question): questionCard(question)
            case .dialog(let dialog): dialogCard(dialog)
            default: EmptyView()
            }
        }
        .disabledInDemo(.sessionActions)
    }

    private func permissionCard(_ permission: PermissionActivity) -> some View {
        let presentation = PermissionPresentation(permission: permission)
        let plan = PlanPresentation(permission: permission)
        return CardFrame(face: .permission(permission), ref: ref, gate: gate, perform: { kind in
            if kind == .allow { request(.allow, permission) } else { send(kind, permission.requestId) }
        }) {
            if plan?.offersChoices != true {
                Menu("More", systemImage: "ellipsis") {
                    Button(CardWords.alwaysAllow) { request(.allowAlways, permission) }
                }
                .labelStyle(.iconOnly)
                .menuStyle(.button)
                .buttonStyle(.plain)
                .foregroundStyle(.secondary)
            }
        } content: {
            if let plan {
                PlanText(plan: plan.plan)
            } else {
                // Everything that is approved, whole: a long one scrolls inside its box, so Deny and Allow stay in reach.
                CollapsiblePreview(preview: QuestionDetails.Preview(presentation.summary), identifier: "permission-summary")
            }
        }
        .confirmationDialog(
            confirmation.title,
            isPresented: $pendingAllow.isPresent(),
            titleVisibility: .visible
        ) {
            Button(confirmation.buttonTitle, role: .destructive) { confirmAllow(permission) }
            Button("Cancel", role: .cancel) { pendingAllow = nil }
        } message: {
            Text(confirmation.message)
        }
    }

    /// The words of the confirmation the pending answer asks for (#530); none waits while the dialog is hidden.
    private var confirmation: CardWords.Confirmation {
        CardWords.confirmation(for: pendingAllow ?? .allow)
    }

    @ViewBuilder
    private func questionCard(_ question: QuestionActivity) -> some View {
        if let parts = QuestionAnswers(question: question, support: model.questionSupport(on: ref.machineID)) {
            QuestionPartsCard(question: question, ref: ref, chosen: parts)
        } else {
            CardFrame(face: .question(question, answers: nil), ref: ref, gate: gate) {
                QuestionDetailsView(details: QuestionDetails(question: question)) { option in
                    CardChoiceButton(text: option, isBusy: gate.isChosen(option)) { send(.option(option), question.requestId) }
                }
            }
        }
    }

    /// A dialog Claude Code asks itself: its title and words; its choices are the card's buttons.
    private func dialogCard(_ dialog: DialogActivity) -> some View {
        let shown = DialogPresentation(dialog, now: Date())
        return CardFrame(face: .dialog(shown), ref: ref, gate: gate, perform: { send($0, dialog.requestId) }) {
            if !shown.text.isEmpty { Text(shown.text).font(.body) }
            // What an answer sends (L-6): the held messages' own words, whole and in order, and never cut short
            // forever (#531): each one folds only where the card's preview pattern folds, and that fold opens.
            ForEach(Array(shown.heldPreviews.enumerated()), id: \.offset) { _, preview in
                CollapsiblePreview(preview: preview, font: .callout, identifier: "dialog-held-text")
            }
        }
    }

    private func send(_ kind: CardButton.Kind, _ requestID: String) {
        $gate.send(kind, requestID: requestID, in: ref, model: model)
    }

    /// Allow and Always allow: a risky one asks first ("This looks destructive."), named after the answer it sends.
    private func request(_ decision: PermissionDecision, _ permission: PermissionActivity) {
        if SessionAction.decide(decision, on: permission).requiresConfirmation {
            pendingAllow = decision
        } else {
            decide(decision, permission, lock: .allow)
        }
    }

    private func confirmAllow(_ permission: PermissionActivity) {
        guard let decision = pendingAllow else { return }
        pendingAllow = nil
        decide(decision, permission, lock: .allowRisky)
    }

    private func decide(_ decision: PermissionDecision, _ permission: PermissionActivity, lock: LockedAction) {
        $gate.run(CardButton.pendingKey(decision)) {
            guard await BiometricGate.confirm(lock) else { return false }
            return await model.decide(decision, requestID: permission.requestId, in: ref)
        }
    }
}

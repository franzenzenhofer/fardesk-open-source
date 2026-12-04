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
            if kind == .allow { request(.allow, permission, presentation) } else { send(kind, permission.requestId) }
        }) {
            if plan?.offersChoices != true {
                Menu("More", systemImage: "ellipsis") {
                    Button(CardWords.alwaysAllow) { request(.allowAlways, permission, presentation) }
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
                Text(presentation.summary)
                    .font(.system(.body, design: .monospaced))
                    .textSelection(.enabled)
                    .padding(12)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(.secondary.opacity(0.12), in: .rect(cornerRadius: 12))
            }
        }
        .confirmationDialog(
            "This looks destructive.",
            isPresented: Binding(get: { pendingAllow != nil }, set: { if !$0 { pendingAllow = nil } }),
            titleVisibility: .visible
        ) {
            Button(CardWords.allow, role: .destructive) { confirmAllow(permission) }
            Button("Cancel", role: .cancel) { pendingAllow = nil }
        }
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
            // What an answer sends (L-6): the held messages' own words, plain and wrapped to the card's width.
            ForEach(Array(shown.heldTexts.enumerated()), id: \.offset) { _, words in
                Text(words)
                    .font(.callout)
                    .foregroundStyle(.secondary)
                    .lineLimit(8)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("dialog-held-text")
            }
        }
    }

    private func send(_ kind: CardButton.Kind, _ requestID: String) {
        $gate.send(kind, requestID: requestID, in: ref, model: model)
    }

    /// Allow and Always allow: a risky one asks first ("This looks destructive."), then the stronger lock.
    private func request(_ decision: PermissionDecision, _ permission: PermissionActivity, _ presentation: PermissionPresentation) {
        if presentation.requiresConfirmation { pendingAllow = decision } else { decide(decision, permission, lock: .allow) }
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

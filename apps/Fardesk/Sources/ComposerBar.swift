import FardeskModels
import FardeskStore
import SwiftUI

/// The bottom of a chat: the reply field while the session runs (also while it is stopped: sending resumes it), one
/// line and the one Take over button while it runs in its terminal. While a question or a plan waits, the same field
/// is where the owner types his own answer (`OwnAnswer`). In the demo it is shown but greyed.
struct ComposerBar: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    @Environment(VoiceReader.self) private var voice
    let ref: SessionRef
    let session: SessionSummary
    let mode: ComposerMode
    @State private var isTakingOver = false

    var body: some View {
        Group {
            switch mode {
            case .composer: field
            case .resume:
                VStack(alignment: .leading, spacing: 10) {
                    Text(StoppedFooter.statusLine(session, now: .now)).font(.body).foregroundStyle(.secondary)
                        .accessibilityIdentifier("stopped-status")
                    field
                }
            case .takeover(let label): takeoverButton(label)
            case .readOnly(let reason):
                Label(reason, systemImage: FeedSymbol.info).font(.body).foregroundStyle(.secondary)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("read-only-reason")
            }
        }
        .padding()
        .frame(maxWidth: .infinity)
        .background(.bar)
        .disabled(isTakingOver)
        .disabledInDemo(.composer)
    }

    private var field: some View {
        // Reads only the box's own-answer target and its label, never its feed: a streamed row does not run this body again.
        let box = model.feeds.box(for: ref)
        let target = box.ownAnswer
        let chosenEnded = box.chosenCardEnded
        // What is typed and attached stays as the chat's draft (#194); a new chat's goes along when it moves to another id.
        return VStack(alignment: .leading, spacing: 8) {
            if chosenEnded {
                targetLine(CardWords.chosenCardEnded)
            } else if let label = box.ownAnswerLabel {
                targetLine("\(CardWords.answering): \(label)")
            }
            MessageField(placeholder: target?.placeholder ?? "Reply...", draftKey: model.draftKey(for: ref)) { message in
                await send(message, ownAnswer: target, chosenEnded: chosenEnded)
            }
        }
    }

    /// The line above the field naming what the typed answer goes to, and the one escape hatch out of it: make the draft
    /// a separate message when the card cannot take it (#546, #549).
    private func targetLine(_ text: String) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            Text(text).font(.footnote).foregroundStyle(.secondary).lineLimit(2).frame(maxWidth: .infinity, alignment: .leading)
            Button(CardWords.sendAsMessage) { model.feeds.sendAsMessage(for: ref) }
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.primary)
                .buttonStyle(.plain)
                .accessibilityIdentifier("send-as-message")
        }
        .accessibilityIdentifier("answer-target")
    }

    /// The message goes where the chat is: as the own answer of the open card, into a resumed chat, or as a reply. The
    /// app lock's send gate is asked on every path (`sendComposed`, #331).
    private func send(_ message: ComposerMessage, ownAnswer: OwnAnswer?, chosenEnded: Bool) async -> Bool {
        voice.stop()
        let stopped = if case .resume = mode { true } else { false }
        let target = ComposerTarget(ref: ref, stopped: stopped, ownAnswer: ownAnswer, chosenCardEnded: chosenEnded)
        // The quote above the field goes in front of the words (#448); it is read before anything awaits.
        let key = model.draftKey(for: ref)
        let outgoing = model.quoting(message.outgoing, in: key)
        let result = await model.sendComposed(outgoing, to: target, gate: BiometricGate.confirm)
        switch result {
        case .sent:
            model.quoteSent(in: key)
        case .cleared(let fresh):
            model.quoteSent(in: key)
            // The Coordinator's screen stays: it shows the Coordinator's chat, also under the id a /clear gave it (#246).
            if !model.isCoordinator(ref) { coordinator.selection = fresh }
        case .blockedByAttachments:
            model.tell(CardWords.answerCannotCarryAttachments, failed: true, in: .session(ref))
        case .chosenCardEnded:
            model.tell(CardWords.chosenCardEnded, failed: true, in: .session(ref))
        case .failed:
            break
        }
        if case .cleared = result { return true }
        return result == .sent
    }

    private func takeoverButton(_ label: String) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            Label("Running in its terminal", systemImage: FeedSymbol.info).font(.body).foregroundStyle(.secondary)
            BusyChoiceButton(title: label, prominence: .primary) { await takeover() }
                .accessibilityIdentifier("take-over")
        }
    }

    /// The button is busy at once; the bar stays off until the chat is back or the computer refused.
    private func takeover() async {
        isTakingOver = true
        let next = await model.takeover(ref)
        coordinator.selection = next ?? coordinator.selection
        isTakingOver = false
    }
}

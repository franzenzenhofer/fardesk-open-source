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
        // Reads only the box's own-answer target, never its feed: a streamed row does not run this body again.
        let target = model.feeds.box(for: ref).ownAnswer
        // What is typed and attached stays as the chat's draft (#194); a new chat's goes along when it moves to another id.
        return MessageField(placeholder: target?.placeholder ?? "Reply...", draftKey: model.draftKey(for: ref)) { message in
            await send(message, ownAnswer: target)
        }
    }

    /// The message goes where the chat is: as the own answer of the open card, into a resumed chat, or as a reply.
    private func send(_ message: ComposerMessage, ownAnswer: OwnAnswer?) async -> Bool {
        voice.stop()
        let outgoing = message.outgoing
        if let ownAnswer, outgoing.attachments.isEmpty {
            guard await BiometricGate.confirm(.send) else { return false }
            return await model.sendOwnAnswer(ownAnswer, text: outgoing.text.trimmingCharacters(in: .whitespacesAndNewlines), in: ref)
        }
        // The Coordinator's own chat is never resumed as a plain chat (that copy would lack its tools): the message is
        // queued like a reply, and its delivery asks the Coordinator, which continues the conversation, once it ended.
        let onCoordinator = model.isCoordinator(ref)
        let resumes = if case .resume = mode { !onCoordinator } else { false }
        let result = resumes ? await model.resumeAndSend(outgoing, in: ref) : await model.submit(outgoing, to: ref)
        // The Coordinator's screen stays: it shows the Coordinator's chat, also under the id a /clear gave it (#246).
        if case .cleared(let fresh) = result, !onCoordinator { coordinator.selection = fresh }
        return result != .failed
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

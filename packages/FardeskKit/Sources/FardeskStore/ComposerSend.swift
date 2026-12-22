import FardeskModels
import Foundation

/// The app lock's gate as the composer asks it: true when the action may go ahead. The app passes
/// `BiometricGate.confirm`; a test passes its own answer.
public typealias SendGate = @MainActor (LockedAction) async -> Bool

/// Where a composer message in a chat goes.
public struct ComposerTarget: Equatable, Sendable {
    public let ref: SessionRef
    /// The chat is stopped: sending resumes it (never the Coordinator's chat, see `sendComposed`).
    public let stopped: Bool
    /// The open card the owner answers in his own words, when one waits.
    public let ownAnswer: OwnAnswer?
    /// The owner chose a card but it is no longer waiting: the text must not go anywhere of its own accord (#546).
    public let chosenCardEnded: Bool

    public init(ref: SessionRef, stopped: Bool, ownAnswer: OwnAnswer?, chosenCardEnded: Bool = false) {
        self.ref = ref
        self.stopped = stopped
        self.ownAnswer = ownAnswer
        self.chosenCardEnded = chosenCardEnded
    }
}

/// The one way a typed message leaves the composer: every path asks the app lock's send gate first (#331). Typing a
/// message into a chat is remote control of the computer, the same as Allow or an answer.
extension AppModel {
    /// The own answer of the open card, a resumed chat or a reply. Nothing reaches the outbox when the gate refuses.
    public func sendComposed(_ message: OutgoingMessage, to target: ComposerTarget, gate: SendGate) async -> SubmitResult {
        // A card the owner chose that is no longer waiting has no answer route; nothing may go out of its own accord,
        // neither to a different request nor to the ordinary chat. The owner is asked where the text should go (#546).
        guard !target.chosenCardEnded else { return .chosenCardEnded }
        guard await gate(.send) else { return .failed }
        if let ownAnswer = target.ownAnswer {
            // The answer route cannot carry a file or a recording; a message that has one must never turn into an
            // ordinary outbox item on its own. It is blocked and the owner decides what happens next (#549).
            guard message.attachments.isEmpty else { return .blockedByAttachments }
            let text = message.text.trimmingCharacters(in: .whitespacesAndNewlines)
            return await sendOwnAnswer(ownAnswer, text: text, in: target.ref) ? .sent : .failed
        }
        // The Coordinator's own chat is never resumed as a plain chat (that copy would lack its tools): the message is
        // queued like a reply, and its delivery asks the Coordinator, which continues the conversation, once it ended.
        let resumes = target.stopped && !isCoordinator(target.ref)
        let result = resumes
            ? await resumeAndSend(message, in: target.ref, from: .composer)
            : await submit(message, to: target.ref, from: .composer)
        // "Send as message" holds for this one message: the next card that waits takes the composer's answer again.
        if result != .failed { feeds.clearChosenCard(for: target.ref) }
        return result
    }

    /// The Coordinator's first message, from its empty screen. False when no hub is known yet or the gate refused.
    public func askCoordinatorComposed(_ message: OutgoingMessage, gate: SendGate) async -> Bool {
        guard let machine = hubMachineID else {
            tell("No machine yet - connecting to the hub...", failed: false)
            return false
        }
        guard await gate(.send) else { return false }
        askCoordinatorQueued(message, on: machine, from: .composer)
        return true
    }
}

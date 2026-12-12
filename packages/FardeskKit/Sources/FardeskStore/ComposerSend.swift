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

    public init(ref: SessionRef, stopped: Bool, ownAnswer: OwnAnswer?) {
        self.ref = ref
        self.stopped = stopped
        self.ownAnswer = ownAnswer
    }
}

/// The one way a typed message leaves the composer: every path asks the app lock's send gate first (#331). Typing a
/// message into a chat is remote control of the computer, the same as Allow or an answer.
extension AppModel {
    /// The own answer of the open card, a resumed chat or a reply. Nothing reaches the outbox when the gate refuses.
    public func sendComposed(_ message: OutgoingMessage, to target: ComposerTarget, gate: SendGate) async -> SubmitResult {
        guard await gate(.send) else { return .failed }
        if let ownAnswer = target.ownAnswer, message.attachments.isEmpty {
            let text = message.text.trimmingCharacters(in: .whitespacesAndNewlines)
            return await sendOwnAnswer(ownAnswer, text: text, in: target.ref) ? .sent : .failed
        }
        // The Coordinator's own chat is never resumed as a plain chat (that copy would lack its tools): the message is
        // queued like a reply, and its delivery asks the Coordinator, which continues the conversation, once it ended.
        let resumes = target.stopped && !isCoordinator(target.ref)
        return resumes ? await resumeAndSend(message, in: target.ref) : await submit(message, to: target.ref)
    }

    /// The Coordinator's first message, from its empty screen. False when no hub is known yet or the gate refused.
    public func askCoordinatorComposed(_ message: OutgoingMessage, gate: SendGate) async -> Bool {
        guard let machine = hubMachineID else {
            tell("No machine yet - connecting to the hub...", failed: false)
            return false
        }
        guard await gate(.send) else { return false }
        askCoordinatorQueued(message, on: machine)
        return true
    }
}

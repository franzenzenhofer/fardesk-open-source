import FardeskStore
import SwiftUI

/// Sending from the reply field: one rule for the Send button, Return and Stop and send (`canSend`, #413), the field
/// cleared at once, or once Face ID has answered when the app lock asks (`SendTap`, #577), and a refused send put back
/// whole (#328).
extension MessageField {
    func submit() {
        guard canSend else { return }
        let chat = showing.key
        sendTap.begin(promptAhead: BiometricGate.willAsk(.send), gate: BiometricGate.confirm, steps: SendTap.Steps(
            save: { model.drafts.flush() },
            isStillThere: { showing.key == chat && canSend },
            leave: leaveField
        ))
    }

    private func leaveField() {
        TapClock.start("send.pending")
        TapClock.start("send.bubble")
        // Cleared at once: a second tap on Send finds nothing to send, and the message is in the feed already.
        let sent = field.contents.takeForSend()
        echo.sent(sent.text, at: Date())
        field.notice = nil
        let message = ComposerMessage(
            text: sent.text.trimmingCharacters(in: .whitespacesAndNewlines), audio: sent.clip,
            images: sent.attachments.pictures, files: sent.attachments.files
        )
        Task { await deliver(message, sent: sent) }
    }

    private func deliver(_ message: ComposerMessage, sent: ComposerContents<ComposerImage, ComposerFile>.Sent) async {
        // The keyboard may commit an open suggestion right after the clear and bring the sent text back.
        await Task.yield()
        field.contents.text = ComposerSendRule.fieldAfterSend(current: field.contents.text, sent: sent.text)
        guard await send(message) else {
            restore(sent)
            return
        }
        // No second cut here: text in the field now may be typed since the tap. An echo the keyboard brings later is
        // caught when it comes (`echo`, its window starts again now).
        echo.delivered(at: Date())
    }

    /// A failed send comes back without overwriting what was typed or attached since (#328): the failed text,
    /// attachments and recording first, the new ones after them. Newer pictures and files that no longer fit are said.
    private func restore(_ sent: ComposerContents<ComposerImage, ComposerFile>.Sent) {
        echo.failed()
        field.notice = ComposerFileRules.notKeptMessage(count: field.contents.restoreFailed(sent))
    }
}

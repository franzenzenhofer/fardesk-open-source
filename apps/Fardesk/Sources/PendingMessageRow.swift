import FardeskStore
import SwiftUI

/// A message the user just sent, in the feed before the machine confirmed it, with its state in place. What may be done
/// with it comes from `DeliveryFooter` alone. Failed for good: a red "!" beside the bubble, red "Not sent" where the
/// time was, a tap on the bubble tries again (its text is drawn verbatim, so it has no links: a tap always means try
/// again), and the menu holds Try Again, Discard and Info, whose screen gives the reason (chat feel spec 6.3 rules 7, 8
/// and 10; #186).
struct PendingMessageRow: View {
    @Environment(AppModel.self) private var model
    let message: PendingMessage

    var body: some View {
        FeedDrawGuard.drawing { content }
    }

    private var content: some View {
        VStack(alignment: .trailing, spacing: 6) {
            HStack(spacing: 8) {
                Spacer(minLength: 48)
                if footer.isFailed { FailureBadge() }
                MessageMenu(text: message.text, bubble: .own, info: .pending(message.id)) { bubble } actions: { actions }
            }
            if !message.message.attachments.isEmpty {
                PendingAttachmentsView(message: message).overlay { UploadRing(messageID: message.id) }
            }
            DeliveryFooterView(footer: footer)
            // Not sent for good by a computer that recorded why: Report (a tap on the message is its Try again).
            if footer.isFailed, let failure = message.failure {
                FailureWaysView(failure: failure, showsTryAgain: false)
            }
        }
        .frame(maxWidth: .infinity, alignment: .trailing)
        .accessibilityElement(children: .contain)
        // The container speaks the whole state in words, the reason of a failure too: "hello. Not sent: refused ...".
        .accessibilityLabel("\(message.text). \(message.statusLabel)")
        .accessibilityIdentifier("pending-message")
        .onAppear { TapClock.finish("send.pending", model: model) }
        // Felt once, when it turns failed while in sight; a row drawn already failed gives nothing.
        .onChange(of: footer.isFailed) { was, now in Haptics.play(StateTick.tick(for: .messageFailure(wasFailed: was, isFailed: now))) }
    }

    private var footer: DeliveryFooter { message.deliveryFooter }

    @ViewBuilder private var bubble: some View {
        if footer.isFailed {
            Text(verbatim: message.text).ownMessageBox()
                .contentShape(Rectangle())
                .onTapGesture { model.retry(message.id) }
                .accessibilityAddTraits(.isButton)
                .accessibilityHint("Tap to try again")
        } else {
            // The same words as a sent row: the quote strip and white underlined links (#448, #449). A failed bubble above
            // stays plain: a tap on it tries again, and a link would take that tap.
            OwnMessageBody(rowID: message.id.uuidString, text: message.text)
        }
    }

    /// The menu's own part: Try Again and Discard for a message that surely never reached the computer. Why it waits or
    /// failed is on its details screen (Info, #186).
    @ViewBuilder private var actions: some View {
        if footer.isFailed {
            Button("Try Again", systemImage: "arrow.clockwise") { model.retry(message.id) }
        }
        if footer.offersDiscard {
            Button("Discard", systemImage: "trash", role: .destructive) { model.discard(message.id) }
        }
    }
}

import FardeskStore
import SwiftUI

/// Replying with a quote (#448): the menu's Reply and the swipe on a bubble put the message above the reply field, and
/// the send takes the quote along.
extension AppModel {
    /// Shows `text` as the quote above the reply field of `ref` and brings the keyboard up.
    func reply(to messageID: String, quoting text: String, in ref: SessionRef) {
        let key = draftKey(for: ref)
        drafts.setBanner(.quote(messageID: messageID, excerpt: text), for: key)
        drafts.requestFocus(for: key)
    }

    /// The message with the quote above the reply field in front of its words; unchanged when the field shows no quote.
    func quoting(_ message: OutgoingMessage, in key: DraftKey) -> OutgoingMessage {
        guard case .quote(_, let quote)? = drafts.banner(key) else { return message }
        return OutgoingMessage(text: QuotedReply.compose(quote: quote, answer: message.text), attachments: message.attachments)
    }

    /// The quote went out with its message: the banner above the field goes (an edit banner stays).
    func quoteSent(in key: DraftKey) {
        guard case .quote? = drafts.banner(key) else { return }
        drafts.setBanner(nil, for: key)
    }
}

extension EnvironmentValues {
    /// Scrolls the feed to the message a quote answers: given the quote's words and the row that shows the quote. Nil
    /// outside a feed.
    @Entry var showQuotedMessage: ((_ quote: String, _ rowID: String) -> Void)?
}

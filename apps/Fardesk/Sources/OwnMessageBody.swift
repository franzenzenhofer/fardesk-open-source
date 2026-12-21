import FardeskStore
import SwiftUI

/// The words of an own message in its blue box (#448, #449): the quote it answers as a strip on top (a translucent bar and
/// two lines; a tap shows the original message), then the words with their addresses as white underlined links. Own words
/// are plain text, no markdown. Paddings and spacings are `FeedMetrics`, the numbers `RowMeasure` adds up.
struct OwnMessageBody: View {
    @Environment(\.showQuotedMessage) private var showQuoted
    let rowID: String
    let text: String

    var body: some View {
        let parts = QuotedReply.parse(text)
        let words = parts?.answer ?? text
        VStack(alignment: .leading, spacing: FeedMetrics.quotePartSpacing) {
            if let quote = parts?.quote { strip(quote) }
            if parts == nil || !words.isEmpty {
                Text(Linkify.plain(words).styledLinks(ChatStyle.ownLink))
            }
        }
        .ownMessageBox()
    }

    private func strip(_ quote: String) -> some View {
        HStack(spacing: FeedMetrics.quoteBarSpacing) {
            RoundedRectangle(cornerRadius: FeedMetrics.quoteBarWidth / 2)
                .fill(ChatStyle.ownText.opacity(0.6))
                .frame(width: FeedMetrics.quoteBarWidth)
            Text(verbatim: quote)
                .feedFont(.caption)
                .lineLimit(FeedMetrics.quoteLineLimit)
                .foregroundStyle(ChatStyle.ownText.opacity(0.85))
        }
        .fixedSize(horizontal: false, vertical: true)
        .contentShape(.rect)
        .onTapGesture { showQuoted?(quote, rowID) }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityIdentifier("quote-strip")
    }
}

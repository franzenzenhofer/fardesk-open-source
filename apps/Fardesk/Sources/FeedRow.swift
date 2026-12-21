import FardeskModels
import FardeskStore
import SwiftUI

/// One row of the feed, built off the main thread (`FeedItem`): the owner's blue box, Claude's grey card (`ChatStyle`),
/// the steps teaser, a small line or a message still on its way. It reads neither the feed nor the outbox. Every
/// padding and spacing comes from `FeedMetrics`, the numbers the builder measures the row with (`RowMeasure`).
/// A Debug build stops when it does read them while it draws (`FeedDrawGuard`).
struct FeedRow: View, Equatable {
    let item: FeedItem
    /// How a steps row shows (`StepsLook`); the feed decides it from its render. Other rows ignore it.
    var stepsLook = StepsLook.finished

    var body: some View {
        FeedDrawGuard.drawing { content }
    }

    /// Quoted by Reply and the swipe (#448): only a message the computer has (`DeliveryFooter.allowsQuoteAndDetails`).
    private var replyID: String? {
        item.state.footer.map { DeliveryFooter($0).allowsQuoteAndDetails } ?? true ? item.id : nil
    }

    @ViewBuilder private var content: some View {
        switch item.content {
        case .own(let text, let files):
            VStack(alignment: .trailing, spacing: FeedMetrics.ownPartSpacing) {
                if !text.isEmpty {
                    HStack(spacing: 0) {
                        Spacer(minLength: FeedMetrics.ownLeadingGap)
                        MessageMenu(text: text, bubble: .own, info: item.detailsSubject, resend: item.block, replyID: replyID) {
                            OwnMessageBody(rowID: item.id, text: text)
                        }
                    }
                    .swipesToReply(rowID: item.id, text: replyID == nil ? "" : QuotedReply.replyWords(of: text))
                }
                if !files.isEmpty, text.isEmpty {
                    // Pictures or files only: the long-press menu sits on them (Resend, Info); a tap on a picture
                    // still opens it. One element that contains them, so each keeps its own identifier.
                    MessageMenu(text: text, bubble: .own, info: item.detailsSubject, resend: item.block) {
                        AttachedFilesView(files: files).accessibilityElement(children: .contain)
                    }
                } else if !files.isEmpty {
                    AttachedFilesView(files: files)
                }
                if let facts = item.state.footer { DeliveryFooterView(footer: DeliveryFooter(facts)) }
            }
        case .answer(let text, let parts):
            MessageMenu(text: text, bubble: .answer, info: item.detailsSubject, replyID: replyID) { MarkdownText(parts: parts).assistantCard() }
                .swipesToReply(rowID: item.id, text: replyID == nil ? "" : text)
        case .steps(let steps):
            StepsLine(isRunning: stepsLook == .live, text: StepsLook.text(steps, look: stepsLook))
                .accessibilityIdentifier(stepsLook == .live ? "steps-live" : "steps-row")
        case .note(let symbolName, let text):
            if let symbolName {
                NoteLine(symbolName: symbolName, text: text)
            } else {
                Text(text).feedFont(.caption).foregroundStyle(.secondary).frame(maxWidth: .infinity)
            }
        case .pending(let message):
            PendingMessageRow(message: message)
        }
    }
}

/// The teaser of the work between two messages: one small grey line, a spinner while a step runs.
struct StepsLine: View {
    let isRunning: Bool
    let text: String

    var body: some View {
        HStack(spacing: FeedMetrics.stepsIconSpacing) {
            if isRunning {
                Spinner(size: .mini)
            } else {
                Image(systemName: "ellipsis.circle").foregroundStyle(.tertiary)
            }
            Text(text).lineLimit(1).truncationMode(.middle)
        }
        .font(.footnote)
        .foregroundStyle(.secondary)
        .accessibilityElement(children: .combine)
    }
}

/// A note with its symbol: the symbol in its own box, then the words on the first line's baseline. What a label of
/// the system draws, written out so that its spacing is a named number (pixel-identical on the Mac, 2026-11-30).
struct NoteLine: View {
    let symbolName: String
    let text: String

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: FeedMetrics.noteIconSpacing) {
            Image(systemName: symbolName).accessibilityHidden(true)
            Text(text)
        }
        .font(FeedFonts.font(.note))
        .foregroundStyle(.secondary)
    }
}

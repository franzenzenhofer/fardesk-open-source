import FardeskStore
import SwiftUI

/// Text handed to a `.sheet(item:)`.
struct SelectedText: Identifiable {
    let id = UUID()
    let text: String

    init(_ text: String) { self.text = text }
}

/// Read-only text in a full-height sheet, for exact selecting and copying of a part: one message or the whole chat.
/// A standard `Text` with `.textSelection(.enabled)`; Done closes it.
struct SelectableTextSheet: View {
    let title: String
    let text: String
    /// The text with its markdown parsed, off the main thread (a whole chat is long); nothing shows until it is there.
    @State private var rendered: AttributedString?

    var body: some View {
        NavigationStack {
            ScrollView {
                // Markdown inline (links, bold, code) kept, line breaks as written: links open from here, since a tap
                // on a bubble does not open a link inside it.
                Text((rendered ?? AttributedString()).styledLinks(ChatStyle.cardLink))
                    .textSelection(.enabled)
                    .tint(ChatStyle.cardLink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding()
            }
            .doneSheetBar(title, doneID: "selectable-text-done")
            .task(id: text) { rendered = await ParsedMarkdown.inlineOffMain(text) }
        }
        .presentationDetents([.large])
        .presentationDragIndicator(.visible)
        #if os(macOS)
        .frame(minWidth: 520, minHeight: 440)
        #endif
        .accessibilityIdentifier("selectable-text-sheet")
    }
}

/// Whose bubble a `MessageMenu` is on; it names the bubble for the UI tests ("message-menu-own", "message-menu-answer").
enum MessageBubble: String { case own, answer }

/// A chat bubble with the standard menu on a long press: Copy, Select Text (a read-only text sheet), Share, Reply (a quote above the reply field, #448), Resend (an
/// own row the chat already has, #241), Reply (quotes the message above the reply field, #448), Info (the message's details screen), then the bubble's own actions (a message
/// that waits or failed: Try Again, Discard). Copy, Select Text and Share only when there are words: an own message of
/// pictures or files only gets Resend and Info alone. A context menu, not a `Menu`: the lifted bubble keeps its box and colour while the menu is open, and a tap leaves links
/// alone. Info is offered in every state: a message that waits or failed needs its reason more than any other (spec 6.3
/// rule 7 takes quote and delete from those, not Info).
///
/// While the menu is open the feed's renders wait (`FeedHand`), so no row lands under the lifted bubble. A SwiftUI
/// context menu reports neither its opening nor its closing; its items appear when it opens and disappear when it
/// closes, so the items say it (every item reports the same hold, which counts once). Where that signal is missed,
/// the feed's longest wait (one second) lands the rows.
struct MessageMenu<Content: View, Actions: View>: View {
    @Environment(AppModel.self) private var model
    @Environment(\.attachmentSession) private var session
    @Environment(\.noticeScope) private var noticeScope
    @Environment(\.feedHand) private var hand
    typealias Bubble = MessageBubble

    let text: String
    let bubble: Bubble
    /// What Info opens; nil: the bubble has no details.
    let info: MessageDetailsSubject?
    /// The own row Resend sends again; nil: no Resend (an answer, a message still in the outbox).
    var resend: FeedBlock?
    /// The row Reply quotes (#448); nil: no Reply (a message that is not at the computer yet, a row without words).
    var replyID: String?
    @ViewBuilder let content: Content
    @ViewBuilder let actions: Actions
    @State private var isSelecting = false
    @State private var details: MessageDetailsSubject?
    @State private var menuID = UUID().uuidString

    var body: some View {
        content
            .overlay(alignment: .leading) { preparing }
            .contextMenu {
                Group {
                    if !text.isEmpty {
                        Button("Copy", systemImage: "doc.on.doc") {
                            Clipboard.copy(text)
                            model.tell("Copied the message", failed: false, in: noticeScope)
                        }
                        Button("Select Text", systemImage: "text.cursor") { isSelecting = true }
                        ShareLink(item: text)
                    }
                    if let replyID, let session, !text.isEmpty {
                        Button("Reply", systemImage: "arrowshape.turn.up.left") { model.reply(to: replyID, quoting: QuotedReply.replyWords(of: text), in: session) }
                            .accessibilityIdentifier("message-reply")
                    }
                    if bubble == .own, let resend { ResendMenuItem(block: resend) }
                    if offersInfo { Button("Info", systemImage: FeedSymbol.info) { openDetails() } }
                    actions
                }
                .holdsFeed(.menu(menuID), hand: hand)
            }
        .sheet(isPresented: $isSelecting) { SelectableTextSheet(title: "Message", text: text) }
        .sheet(item: $details) { MessageDetailsSheet(subject: $0, ref: session) }
        .accessibilityIdentifier("message-menu-\(bubble.rawValue)")
    }

    /// Beside the bubble being resent while its files load; the chat's notice says the words (#462).
    @ViewBuilder private var preparing: some View {
        if let resend, let session, model.isPreparingResend(resend, in: session) {
            Spinner(size: .small)
                .offset(x: -FeedMetrics.ownLeadingGap * 0.75)
                .accessibilityLabel(ResendWords.preparing)
                .accessibilityIdentifier("resend-preparing")
        }
    }

    /// A message in the outbox has its facts in the outbox; a row of a chat needs that chat.
    private var offersInfo: Bool {
        switch info {
        case .pending: true
        case .own, .answer: session != nil
        case nil: false
        }
    }

    /// Opens the details screen: Info in the menu, and the swipe of row 4.2 calls this too.
    func openDetails() {
        guard offersInfo else { return }
        details = info
    }
}

extension MessageMenu where Actions == EmptyView {
    /// The standard menu alone: every bubble the computer already has.
    init(
        text: String, bubble: MessageBubble, info: MessageDetailsSubject?, resend: FeedBlock? = nil, replyID: String? = nil,
        @ViewBuilder content: () -> Content
    ) {
        self.init(text: text, bubble: bubble, info: info, resend: resend, replyID: replyID, content: content, actions: { EmptyView() })
    }
}

/// Resend in the menu of an own row (#241): the same words and files go out again as a new message, on the path the
/// composer takes. Off where the composer is off (a chat in its terminal, a read-only chat, `/clear`); greyed in the
/// demo. No question first: the new bubble shows at once, and Discard on it while it is queued is the undo. Its own
/// view, so only the open menu reads the chat's state, never the row as it is drawn.
private struct ResendMenuItem: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    @Environment(\.attachmentSession) private var session
    let block: FeedBlock

    var body: some View {
        if let session, model.canResend(block, in: session) {
            Button(ResendWords.title, systemImage: ResendWords.symbol) {
                Task {
                    let result = await model.resend(block, in: session)
                    Haptics.play(StateTick.tick(for: .resent(result)))
                    // A stopped chat that resumed into another chat: the screen follows it, as after a send.
                    if case .cleared(let moved) = result { coordinator.selection = moved }
                }
            }
            .disabledInDemo(.composer)
            .accessibilityIdentifier("message-resend")
        }
    }
}

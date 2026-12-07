import Foundation

/// One finished row of the feed, built off the main thread: what it shows (`content`, with the markdown parsed) and what
/// changes without new content (`state`). A row view takes only this; it reads neither the feed nor the outbox.
///
/// A class, immutable: a row that did not change is the same instance in the next render, so carrying it over costs one
/// reference and comparing it costs one pointer.
public final class FeedItem: Identifiable, Sendable {
    public enum Content: Sendable {
        case own(text: String, files: [AttachedFile])
        case answer(text: String, parts: [ParsedMarkdown])
        case steps(FeedSteps)
        case note(symbolName: String?, text: String)
        /// A message of this app on its way, before the transcript has it.
        case pending(PendingMessage)
    }

    public struct State: Equatable, Sendable {
        /// What the footer under an own message is decided from (`DeliveryFooter`); nil for every other row.
        public let footer: DeliveryFooter.Facts?
    }

    public let id: String
    /// The block the row was built from; nil for a pending message.
    public let block: FeedBlock?
    public let content: Content
    public let state: State
    /// The row's measured size for the style it was built in (`FeedRender.style`); nil when it is not measured
    /// (`RowMeasure` says which rows are not).
    public let size: RowSize?

    private init(id: String, block: FeedBlock?, content: Content, state: State, size: RowSize?) {
        self.id = id
        self.block = block
        self.content = content
        self.state = state
        self.size = size
    }

    convenience init(block: FeedBlock, delivered: Set<String>, style: FeedStyle, parse: (String) -> [ParsedMarkdown]) {
        let content: Content = switch block {
        case .user(_, let text, let files, _): .own(text: text, files: files)
        case .assistant(_, let text): .answer(text: text, parts: parse(text))
        case .steps(_, let steps): .steps(steps)
        case .note(_, let symbolName, let text): .note(symbolName: symbolName, text: text)
        }
        let state = Self.state(of: block)
        self.init(id: block.id, block: block, content: content, state: state, size: style.size(of: content, state: state))
    }

    convenience init(pending message: PendingMessage) {
        self.init(
            id: message.id.uuidString, block: nil, content: .pending(message),
            state: State(footer: .outbox(message.state, sentAt: message.createdAt)), size: nil
        )
    }

    /// This row with the state `delivered` gives it: the same instance when that changes nothing. The size stays: no
    /// state changes a row's height (the footer's mark has one slot for every mark).
    func restated(delivered: Set<String>) -> FeedItem {
        guard let block else { return self }
        let state = Self.state(of: block)
        return state == self.state ? self : FeedItem(id: id, block: block, content: content, state: state, size: size)
    }

    /// This row measured again in `style`, its content (the parsed markdown) kept: the same instance when the size is.
    func measured(in style: FeedStyle) -> FeedItem {
        let size = style.size(of: content, state: state)
        return size == self.size ? self : FeedItem(id: id, block: block, content: content, state: state, size: size)
    }

    /// Own rows get the footer facts. Every user row of the transcript is in Claude's context, so Claude got it: two blue
    /// checks, also for a message sent before the app started or matched to no outbox entry (#266; before, such a row
    /// showed the time alone and looked unread). `delivered` (the rows this app saw arrive) no longer changes the mark.
    private static func state(of block: FeedBlock) -> State {
        guard case .user(_, _, _, let sentAt) = block else { return State(footer: nil) }
        return State(footer: .transcript(sentAt: sentAt, gotIt: true))
    }

    var pendingMessage: PendingMessage? {
        if case .pending(let message) = content { message } else { nil }
    }
}

extension FeedItem: Equatable {
    /// The parsed parts are not compared: they are made from the block's text, so the same block means the same parts.
    public static func == (lhs: FeedItem, rhs: FeedItem) -> Bool {
        lhs === rhs
            || lhs.id == rhs.id && lhs.block == rhs.block && lhs.state == rhs.state && lhs.pendingMessage == rhs.pendingMessage
    }
}

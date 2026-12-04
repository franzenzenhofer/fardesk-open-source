import Foundation

/// What sits above the reply field (chat feel spec 3.2): a quote of a message (row 4.1) or the message being edited
/// (row 4.4). No banner is `nil`. Those rows only set it (`DraftStore.setBanner`); the composer shows it and its close
/// button takes it away.
public enum ComposerBanner: Equatable, Sendable {
    case quote(messageID: String, excerpt: String)
    case edit(messageID: String, excerpt: String)

    /// The longest excerpt the banner shows; the rest is cut with an ellipsis.
    public static let excerptLimit = 120

    public var messageID: String {
        switch self {
        case .quote(let id, _), .edit(let id, _): id
        }
    }

    public var title: String {
        switch self {
        case .quote: "Quote"
        case .edit: "Edit message"
        }
    }

    public var symbol: String {
        switch self {
        case .quote: "quote.opening"
        case .edit: "pencil"
        }
    }

    /// The message's words on one line: line breaks and runs of spaces become one space, at most `excerptLimit` characters.
    public var line: String {
        let excerpt = switch self {
        case .quote(_, let text), .edit(_, let text): text
        }
        let words = excerpt.split(whereSeparator: \.isWhitespace).joined(separator: " ")
        guard words.count > Self.excerptLimit else { return words }
        return String(words.prefix(Self.excerptLimit - 1)).trimmingCharacters(in: .whitespaces) + "\u{2026}"
    }
}

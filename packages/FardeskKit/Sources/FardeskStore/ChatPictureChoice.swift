import FardeskModels

/// What a chat shows as its picture, decided in one place for the list, Older chats and the picture editor.
public enum ChatPictureChoice: Equatable, Sendable {
    /// The picture the user (or the coordinator on request) set: fetched by its hash.
    case own(hash: String)
    /// The daemon's generated pattern: fetched by its hash.
    case abstract(hash: String)
    /// Drawn on the device.
    case emoji(EmojiPicture)
    /// The agent's avatar: no picture and the abstract style, from a daemon that draws none.
    case agent

    public init(session: SessionSummary, style: DefaultPictureStyle) {
        let label = session.label
        if let hash = label.image, label.imageSource != .auto {
            self = .own(hash: hash)
        } else if let chosen = label.emoji {
            // The coordinator chose a word-game pair for this chat: shown in either style.
            self = .emoji(EmojiPicture(sessionID: session.id, family: session.family, chosen: (main: chosen.main, companion: chosen.companion)))
        } else if style == .emoji {
            self = .emoji(EmojiPicture(sessionID: session.id, family: session.family))
        } else if let hash = label.image {
            self = .abstract(hash: hash)
        } else {
            self = .agent
        }
    }

    /// The hash of the picture to fetch from the machine; nil when the device draws the picture itself.
    public var imageHash: String? {
        switch self {
        case .own(let hash), .abstract(let hash): hash
        case .emoji, .agent: nil
        }
    }

    public var emojiPicture: EmojiPicture? {
        if case .emoji(let picture) = self { picture } else { nil }
    }
}

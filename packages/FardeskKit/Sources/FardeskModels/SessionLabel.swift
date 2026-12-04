import Foundation

/// The user's own name, colour and pin for a session (docs/design/SESSION-LABELS.md). Stored on the daemon.
public struct SessionLabel: Codable, Sendable, Hashable {
    /// Custom name; nil shows the session's own title.
    public let name: String?
    public let color: LabelColor?
    public let pinned: Bool
    /// 16-hex content hash of the chat's own image; nil when it has none. Changes whenever the image changes.
    public let image: String?
    /// Who set the name; absent means the user (daemon without "label-source").
    public let nameSource: Source?
    /// Who set the image; absent means the user. `.auto` is a generated picture (daemon with "auto-image").
    public let imageSource: Source?
    /// The coordinator's emoji word-game pair (daemon with "chat-emoji"); nil = the app's own pair from the chat id.
    public let emoji: EmojiPair?

    /// A big emoji and a small companion that rhyme or pun (shark + bark).
    public struct EmojiPair: Codable, Sendable, Hashable {
        public let main: String
        public let companion: String

        public init(main: String, companion: String) {
            self.main = main
            self.companion = companion
        }
    }

    public enum Source: String, TolerantEnum {
        case user, auto, unknown
    }

    public static let none = SessionLabel(name: nil, color: nil, pinned: false)

    public init(name: String?, color: LabelColor?, pinned: Bool, image: String? = nil, nameSource: Source? = nil, imageSource: Source? = nil, emoji: EmojiPair? = nil) {
        self.name = name
        self.color = color
        self.pinned = pinned
        self.image = image
        self.nameSource = nameSource
        self.imageSource = imageSource
        self.emoji = emoji
    }

    private enum CodingKeys: String, CodingKey { case name, color, pinned, image, nameSource, imageSource, emoji }

    /// The image key is optional on the wire (null or missing means no image) so an older machine still decodes.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String?.self, forKey: .name)
        color = try c.decode(LabelColor?.self, forKey: .color)
        pinned = try c.decode(Bool.self, forKey: .pinned)
        image = try c.decodeIfPresent(String.self, forKey: .image)
        nameSource = try c.decodeIfPresent(Source.self, forKey: .nameSource)
        imageSource = try c.decodeIfPresent(Source.self, forKey: .imageSource)
        emoji = try c.decodeIfPresent(EmojiPair.self, forKey: .emoji)
    }

    /// Writes null for no name or no colour: the contract always carries all three keys.
    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name)
        try c.encode(color, forKey: .color)
        try c.encode(pinned, forKey: .pinned)
        try c.encode(image, forKey: .image)
        try c.encodeIfPresent(nameSource, forKey: .nameSource)
        try c.encodeIfPresent(imageSource, forKey: .imageSource)
        try c.encodeIfPresent(emoji, forKey: .emoji)
    }
}

/// `POST /v1/sessions/:id/image`: the content hash of the stored image.
public struct ImageResult: Codable, Sendable, Hashable {
    public let ok: Bool
    public let image: String
}

/// `POST /v1/sessions/:id/name` (feature "generate-name"): the name the chat got, "project: current task".
public struct NameResult: Codable, Sendable, Hashable {
    public let ok: Bool
    public let name: String

    public init(ok: Bool, name: String) {
        self.ok = ok
        self.name = name
    }
}

/// `POST /v1/sessions/:id/label`: a patch, every key optional. `.some(nil)` clears a name or colour.
public struct LabelRequest: Codable, Sendable, Hashable {
    public let name: String??
    public let color: LabelColor??
    public let pinned: Bool?
    /// The coordinator's emoji pair; .some(nil) clears it. The app itself never sends one.
    public let emoji: SessionLabel.EmojiPair??
    /// Who makes the change; absent means the user.
    public let by: Author?

    public enum Author: String, TolerantEnum {
        case user, auto
        case autoOnRequest = "auto-on-request"
        case unknown
    }

    public static func rename(_ name: String?) -> LabelRequest { LabelRequest(name: .some(name), color: nil, pinned: nil) }
    public static func color(_ color: LabelColor?) -> LabelRequest { LabelRequest(name: nil, color: .some(color), pinned: nil) }
    public static func pin(_ pinned: Bool) -> LabelRequest { LabelRequest(name: nil, color: nil, pinned: pinned) }

    public init(name: String??, color: LabelColor??, pinned: Bool?, emoji: SessionLabel.EmojiPair?? = nil, by: Author? = nil) {
        self.name = name
        self.color = color
        self.pinned = pinned
        self.emoji = emoji
        self.by = by
    }

    private enum CodingKeys: String, CodingKey { case name, color, pinned, emoji, by }

    /// A missing key stays nil (not changed); a key with null becomes .some(nil) (cleared).
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = c.contains(.name) ? .some(try c.decode(String?.self, forKey: .name)) : nil
        color = c.contains(.color) ? .some(try c.decode(LabelColor?.self, forKey: .color)) : nil
        pinned = try c.decodeIfPresent(Bool.self, forKey: .pinned)
        emoji = c.contains(.emoji) ? .some(try c.decode(SessionLabel.EmojiPair?.self, forKey: .emoji)) : nil
        by = try c.decodeIfPresent(Author.self, forKey: .by)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        if let name { try c.encode(name, forKey: .name) }
        if let color { try c.encode(color, forKey: .color) }
        try c.encodeIfPresent(pinned, forKey: .pinned)
        if let emoji { try c.encode(emoji, forKey: .emoji) }
        try c.encodeIfPresent(by, forKey: .by)
    }
}

/// What a typed name becomes: trimmed and at most `maxLength` UTF-16 units (the daemon's count, see `UTF16Limit`);
/// empty, or the session's own title, means no custom name (nil).
public enum SessionLabelName {
    public static let maxLength = 80

    public static func normalised(_ typed: String, title: String?) -> String? {
        let trimmed = UTF16Limit.cut(typed.trimmingCharacters(in: .whitespacesAndNewlines), to: maxLength)
        if trimmed.isEmpty || trimmed == title { return nil }
        return trimmed
    }
}

extension SessionSummary {
    /// The name the list and the chat header show: the user's own name, else the session title.
    public var displayTitle: String { label.name ?? title }

    /// The colour the list shows next to the session: the user's own pick always wins; the daemon's automatic
    /// colour only while automatic colour coding is on (`ColourCoding`).
    public func shownColor(automatic: Bool) -> LabelColor? {
        label.color ?? (automatic ? autoColor : nil)
    }
}

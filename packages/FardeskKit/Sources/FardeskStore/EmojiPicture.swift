import Foundation

/// Settings > Appearance, "Pictures": what a chat without its own picture shows. Emojis are the default (owner,
/// 2026-11-24: "I like the emojis much more"); the abstract pattern the daemon draws stays as the other choice.
/// Kept in `UserDefaults` on this device, like the other appearance switches.
public enum DefaultPictureStyle: String, CaseIterable, Sendable, Identifiable {
    case emoji
    case abstract

    public static let key = "chatPictures.defaultStyle"
    public static let defaultValue = DefaultPictureStyle.emoji

    public var id: String { rawValue }

    public var title: String {
        switch self {
        case .emoji: "Emojis"
        case .abstract: "Abstract patterns"
        }
    }
}

/// The emoji picture of one chat: a big emoji and a small companion on a soft colour, each a little tilted, so
/// the list looks hand-made and chats are told apart at a glance. Everything comes from the session id alone:
/// the same chat shows the same picture on every device and after every launch, with no network and no file.
public struct EmojiPicture: Equatable, Sendable {
    public let emoji: String
    public let companion: String
    /// The background as RGB hex.
    public let backgroundHex: UInt32
    /// The tilt of the big emoji and of the companion, in degrees.
    public let tiltDegrees: Double
    public let companionTiltDegrees: Double

    public static let maxTiltDegrees = 12.0

    /// Where the two emojis sit, as shares of the picture's side (x to the trailing side, y downwards). The list
    /// puts the state badge on the bottom trailing corner of the picture, so the companion sits bottom leading,
    /// where nothing covers it, and the big emoji leans a little to the other side. One place for the app and the
    /// preview tool.
    public enum Layout {
        public static let emojiSize = 0.52
        public static let emojiOffsetX = 0.03
        public static let emojiOffsetY = -0.08
        public static let companionSize = 0.28
        public static let companionOffsetX = -0.21
        public static let companionOffsetY = 0.2
    }

    /// `family`: the daemon's family key of the chat (#242). Chats of one family share the big emoji and the colour of
    /// the ground; each chat has its own companion, a lighter or deeper step of that colour and its own tilts, so they
    /// look like one family and can still be told apart. nil: everything from the chat id, as before.
    /// `chosen`: the coordinator's pair for this chat (main, companion); the colour and the tilts still come from the chat
    /// id and the family. Plain strings, so this file builds on its own (the emoji preview tool compiles it alone).
    public init(sessionID: String, family: String? = nil, chosen: (main: String, companion: String)? = nil) {
        var bits = StableBits(text: sessionID)
        let pair = bits.pick(Self.pairs)
        let ground = bits.pick(Self.backgrounds)
        tiltDegrees = bits.tilt(upTo: Self.maxTiltDegrees)
        companionTiltDegrees = bits.tilt(upTo: Self.maxTiltDegrees)
        guard let family else {
            emoji = chosen?.main ?? pair.emoji
            companion = chosen?.companion ?? pair.companion
            backgroundHex = ground
            return
        }
        var kin = StableBits(text: "family:\(family)")
        let familyPair = kin.pick(Self.pairs)
        let familyGround = kin.pick(Self.backgrounds)
        emoji = chosen?.main ?? familyPair.emoji
        companion = chosen?.companion ?? bits.pick(Self.companions(besides: familyPair.emoji))
        backgroundHex = Self.shade(familyGround, step: bits.pick(Self.shadeSteps))
    }

    /// The family look of a chat without its own pair: the big emoji and the base colour all chats of the family share.
    public static func familyLook(_ family: String) -> (emoji: String, backgroundHex: UInt32) {
        var kin = StableBits(text: "family:\(family)")
        let pair = kin.pick(pairs)
        return (pair.emoji, kin.pick(backgrounds))
    }

    /// The companions a chat of a family can have: every small emoji of the word games, never the big one itself.
    static func companions(besides main: String) -> [String] {
        pairs.map(\.companion).filter { $0 != main }
    }

    /// The steps of the family colour per chat: a share towards white (above 0) or towards black (below 0).
    static let shadeSteps: [Double] = [0.5, 0.3, 0.12, 0, -0.1]

    /// `hex` moved `step` of the way to white (step above 0) or to black (below 0).
    static func shade(_ hex: UInt32, step: Double) -> UInt32 {
        let target: Double = step > 0 ? 255 : 0
        let share = abs(step)
        let channel = { (shift: UInt32) -> UInt32 in
            let value = Double((hex >> shift) & 0xFF)
            return UInt32((value + (target - value) * share).rounded()) << shift
        }
        return channel(16) | channel(8) | channel(0)
    }

    /// The big emoji and its small companion as one word game (owner, 2026-11-24: "shark bark, elephant pants, dragon
    /// wagon, cat bed"): a rhyme or a pun, so the picture looks chosen, not random. Big one first.
    static let pairs: [(emoji: String, companion: String)] = [
        ("🦈", "🐕"), ("🐘", "👖"), ("🐉", "🚃"), ("🐈", "🛏️"), ("🐐", "⛵"), ("🐻", "🪑"), ("🐟", "🍽️"), ("🐝", "🔑"),
        ("🦆", "🛻"), ("🐸", "🪵"), ("🐌", "✉️"), ("🐭", "🏠"), ("🦊", "🧦"), ("🐍", "🎂"), ("🐙", "🚌"), ("🐋", "🪣"),
        ("🦀", "🚕"), ("🐑", "🚙"), ("🐊", "🔒"), ("🐛", "☕"), ("🦎", "🧙"), ("🐀", "🎩"), ("🐶", "🌫️"), ("🦌", "🍺"),
        ("🦒", "😂"), ("🐺", "⛳"), ("🦙", "🎭"), ("👻", "🍞"), ("🦭", "🥘"), ("🐢", "🏁"), ("🐒", "🔧"), ("🦉", "🌙"),
        ("🐔", "🖊️"), ("🐄", "🔔"), ("🦁", "👑"), ("🐧", "🤵"), ("🦔", "🎈"), ("🐿️", "🥜"), ("🦥", "🛌"), ("🐪", "🏜️"),
        ("🦖", "🦴"), ("🐼", "🎋"), ("🦩", "🦵"), ("🤖", "🔩"), ("🦄", "🌽"), ("🐷", "🕺"), ("🐴", "🧭"), ("🦇", "🏏"),
        ("🐰", "💰"), ("🦨", "🎸"), ("🐜", "🌱"), ("🦗", "🎟️"),
    ]

    /// Soft, clear colours: the emojis carry the strong colour, the ground only tells chats apart.
    static let backgrounds: [UInt32] = [
        0xFFD1A6, 0xFFB3B3, 0xFFC2DE, 0xE9C2FF, 0xCFC2FF, 0xB3CCFF,
        0xA6DCFF, 0xA6EDE8, 0xB3F0C2, 0xD6F2A6, 0xFFE9A6, 0xFFD66B,
    ]
}

/// Stable choices from a text: FNV-1a over its bytes (the same on every device and launch, unlike Swift's own
/// seeded hashing), then one SplitMix64 step per choice so the choices do not move together.
struct StableBits {
    private var state: UInt64

    private static let offsetBasis: UInt64 = 0xCBF2_9CE4_8422_2325
    private static let prime: UInt64 = 0x0000_0100_0000_01B3
    /// Steps of the tilt between minus and plus the limit.
    private static let tiltSteps: UInt64 = 25

    init(text: String) {
        state = Self.offsetBasis
        for byte in text.utf8 { stir(byte) }
    }

    private mutating func stir(_ byte: UInt8) {
        state = (state ^ UInt64(byte)) &* Self.prime
    }

    /// The next well-mixed number (the SplitMix64 step): ids that differ in one digit give unrelated choices.
    private mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var mixed = state
        mixed = (mixed ^ (mixed >> 30)) &* 0xBF58_476D_1CE4_E5B9
        mixed = (mixed ^ (mixed >> 27)) &* 0x94D0_49BB_1331_11EB
        return mixed ^ (mixed >> 31)
    }

    mutating func pick<Element>(_ choices: [Element]) -> Element {
        choices[Int(next() % UInt64(choices.count))]
    }

    /// A tilt between minus and plus `limit` degrees.
    mutating func tilt(upTo limit: Double) -> Double {
        let step = Double(next() % Self.tiltSteps) / Double(Self.tiltSteps - 1)
        return (step * 2 - 1) * limit
    }
}

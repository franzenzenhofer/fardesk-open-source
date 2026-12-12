import Foundation

/// Which draft the composer is still reading back (#414): its text is in the field at once, its pictures, files and
/// recordings come a moment later. Until they are back the composer must not send (Return, Send, Stop and send), or the
/// text would leave alone and the files land in the next message. Each restore gets a token; only the newest restore of
/// the chat the field still shows may complete, so a restore of a chat that was left never puts its files anywhere.
public struct DraftRestoreGate: Equatable, Sendable {
    public struct Token: Equatable, Sendable {
        public let key: DraftKey
        let generation: Int
    }

    private var pending: Token?
    private var generation = 0

    public init() {}

    /// A restore of `key` begins; any older one is no longer current.
    public mutating func begin(_ key: DraftKey) -> Token {
        generation += 1
        let token = Token(key: key, generation: generation)
        pending = token
        return token
    }

    /// The restore of `token` has its files. True when they belong in the field now: it is the newest restore and the
    /// field still shows its chat (`current`). False for a stale token or another chat; nothing changes then.
    public mutating func complete(_ token: Token, current: DraftKey?) -> Bool {
        guard pending == token, current == token.key else { return false }
        pending = nil
        return true
    }

    /// Whether the field showing `key` may send: no restore of that chat is still running.
    public func isReady(for key: DraftKey?) -> Bool {
        guard let key, let pending else { return true }
        return pending.key != key
    }
}

/// The line under a restored draft whose saved files could not all be read (#414): it names each one, the rest of the
/// draft stays usable. Nil when everything came back.
public enum DraftRestoreWords {
    public static let loading = "Loading draft..."

    public static func unreadable(_ missing: [DraftAttachment.Kind: [String]]) -> String? {
        let named = (missing[.file] ?? []).map { "\($0) of this draft could not be read." }
        let counted = [(DraftAttachment.Kind.picture, "picture"), (.audio, "voice recording")].compactMap { kind, noun in
            Self.counted(missing[kind]?.count ?? 0, noun)
        }
        let lines = named + counted
        return lines.isEmpty ? nil : lines.joined(separator: "\n")
    }

    private static func counted(_ count: Int, _ noun: String) -> String? {
        switch count {
        case 0: nil
        case 1: "1 \(noun) of this draft could not be read."
        default: "\(count) \(noun)s of this draft could not be read."
        }
    }
}

import CryptoKit
import Foundation

/// Body of `POST /v1/push/relay` (feature `pushRelay`): the relay registration and the key a computer needs to push to this phone through the relay.
/// `key` is the 256-bit key this phone made for that computer (base64url); the relay never gets it.
public struct PushRelayRequest: Codable, Sendable, Hashable {
    public let relayUrl: String
    public let relayId: String
    public let sendSecret: String
    public let key: String
    public let notifications: [NotificationType]

    public init(relayUrl: String, relayId: String, sendSecret: String, key: String, notifications: [NotificationType]) {
        self.relayUrl = relayUrl
        self.relayId = relayId
        self.sendSecret = sendSecret
        self.key = key
        self.notifications = notifications
    }
}

/// What the notification extension shows after it opened a relay push: the real texts, and what the app needs to open the right chat.
public struct RelayPushContent: Codable, Sendable, Hashable {
    public let title: String
    public let body: String
    public let threadId: String
    public let category: String
    public let data: [String: String]
    /// When the computer sealed the push (seconds since 1970). Nil for a push from a computer older than 4.11: such a push cannot be checked for freshness.
    public let sentAt: Int?

    public init(title: String, body: String, threadId: String, category: String, data: [String: String], sentAt: Int? = nil) {
        self.title = title
        self.body = body
        self.threadId = threadId
        self.category = category
        self.data = data
        self.sentAt = sentAt
    }
}

public enum RelayPushError: Error, Equatable, Sendable {
    /// The key is not 256 bits of base64url.
    case badKey
    /// The push has no relay part, or it is not made of base64url.
    case badEnvelope
    /// Wrong key, wrong relay id, or the push was changed on its way.
    case cannotOpen
}

/// The relay part of a push (`e` in the payload): which registration it belongs to and the sealed text.
public struct RelayEnvelope: Sendable, Hashable {
    public let relayId: String
    public let nonce: String
    public let ciphertext: String
    public let kind: String

    public init(relayId: String, nonce: String, ciphertext: String, kind: String) {
        self.relayId = relayId
        self.nonce = nonce
        self.ciphertext = ciphertext
        self.kind = kind
    }

    /// Reads `e` from the userInfo of a delivered notification; nil when the push is not a relay push.
    public init?(userInfo: [AnyHashable: Any]) {
        guard let part = userInfo["e"] as? [String: Any],
              let relayId = part["r"] as? String, let ciphertext = part["c"] as? String,
              let nonce = part["n"] as? String, let kind = part["k"] as? String
        else { return nil }
        self.init(relayId: relayId, nonce: nonce, ciphertext: ciphertext, kind: kind)
    }
}

/// End-to-end encryption of relay pushes: AES-256-GCM under the key this phone made for the computer, with the relay id as
/// additional data. The daemon seals (daemon/fardeskd/src/push/relayCrypto.ts); the notification extension opens.
public enum RelayPush {
    private static let keyBytes = 32
    private static let tagBytes = 16

    /// A new 256-bit key, base64url, for one computer.
    public static func newKey() -> String {
        Base64URL.encode(Data(SymmetricKey(size: .bits256).withUnsafeBytes { Array($0) }))
    }

    /// A sealed push older than this is shown with the generic text only (SEC-12).
    public static let maxAge: TimeInterval = 24 * 60 * 60

    /// False for a sealed push that is older than 24 hours. A push without a send time (older computer) and one a little in the future (clock skew) pass.
    public static func isFresh(sentAt: Int?, now: Date) -> Bool {
        guard let sentAt else { return true }
        return now.timeIntervalSince1970 - TimeInterval(sentAt) <= maxAge
    }

    public static func open(_ envelope: RelayEnvelope, key: String) throws -> RelayPushContent {
        guard let keyData = Base64URL.decode(key), keyData.count == keyBytes else { throw RelayPushError.badKey }
        guard let nonce = Base64URL.decode(envelope.nonce), let sealed = Base64URL.decode(envelope.ciphertext), sealed.count > tagBytes else {
            throw RelayPushError.badEnvelope
        }
        do {
            let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: nonce), ciphertext: sealed.dropLast(tagBytes), tag: sealed.suffix(tagBytes))
            let plain = try AES.GCM.open(box, using: SymmetricKey(data: keyData), authenticating: Data(envelope.relayId.utf8))
            return try JSONDecoder().decode(RelayPushContent.self, from: plain)
        } catch {
            throw RelayPushError.cannotOpen
        }
    }
}

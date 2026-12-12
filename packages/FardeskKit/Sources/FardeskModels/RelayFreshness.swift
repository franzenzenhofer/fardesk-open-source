import Foundation

/// Remembers the send time of the newest sealed push the notification extension showed for each relay id, so an old one the
/// relay or Apple replays is not shown again (SEC-12). Lives in the extension's own defaults.
public struct RelayFreshness: @unchecked Sendable {
    private let defaults: UserDefaults
    private static let keyPrefix = "fardesk.relay.newest."
    /// How far ahead of this phone's clock a send time may be (clock skew between the computer and the phone).
    public static let maxFutureSkew: TimeInterval = 300

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    /// The send time of the newest push shown for this relay id, if any.
    public func newest(relayId: String) -> Int? {
        defaults.object(forKey: Self.keyPrefix + relayId) as? Int
    }

    /// True when this push may be shown: not older than 24 hours and not older than the newest one shown for this relay id.
    /// A push that may be shown becomes the newest one. A push without a send time is shown (older computer).
    @discardableResult
    public func admit(_ content: RelayPushContent, relayId: String, now: Date) -> Bool {
        guard RelayPush.isFresh(sentAt: content.sentAt, now: now) else { return false }
        guard let sentAt = content.sentAt else { return true }
        // A send time far ahead of this clock would become the "newest" and make every real push after it look old.
        guard TimeInterval(sentAt) - now.timeIntervalSince1970 <= Self.maxFutureSkew else { return false }
        if let newest = newest(relayId: relayId), sentAt < newest { return false }
        // Past the check, `sentAt` is the newest.
        defaults.set(sentAt, forKey: Self.keyPrefix + relayId)
        return true
    }

    /// Forgets the record of one relay id (the registration ended).
    public func forget(relayId: String) {
        defaults.removeObject(forKey: Self.keyPrefix + relayId)
    }
}

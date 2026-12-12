import Foundation

/// The open tap measurements of the app (`TapClock`): when each key was tapped. A stamp is taken once; one older than
/// `maxAge` belonged to a tap whose screen never appeared (the chat was missing, the owner left first) and is dropped,
/// so a later open through another path (a notification, a card) is not reported with the old time.
public struct TapStamps: Sendable {
    /// Longer than any real tap to first visible change, also on a slow network.
    public static let maxAge: TimeInterval = 60

    private var stamps: [String: Date] = [:]

    public init() {}

    public mutating func start(_ key: String, at time: Date) {
        stamps[key] = time
    }

    /// When `key` was tapped, while its measurement is open.
    public func started(_ key: String) -> Date? { stamps[key] }

    /// The tap time of `key`, once; nil when there is none or it is older than `maxAge`.
    public mutating func take(_ key: String, now: Date, maxAge: TimeInterval = Self.maxAge) -> Date? {
        guard let started = stamps.removeValue(forKey: key), now.timeIntervalSince(started) <= maxAge else { return nil }
        return started
    }
}

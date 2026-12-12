import FardeskClient
import FardeskModels
import Foundation

/// What the app hands the relay sync: where the relay is, this phone's push address, what to notify about, and where the keys live.
public struct RelaySetup: Sendable {
    public let relayURL: URL
    public let apnsToken: String
    public let environment: APNsEnvironment
    public let notifications: [NotificationType]
    public let vault: RelayKeyVault

    public init(relayURL: URL, apnsToken: String, environment: APNsEnvironment, notifications: [NotificationType], vault: RelayKeyVault) {
        self.relayURL = relayURL
        self.apnsToken = apnsToken
        self.environment = environment
        self.notifications = notifications
        self.vault = vault
    }
}

/// What a relay sync did, in the words the settings screen shows.
public struct RelayReport: Equatable, Sendable {
    /// The computers that now push to this phone through the relay.
    public var registered: [String] = []
    /// One line per computer that could not be set up, or per step of a turn-off that failed, with the reason.
    public var failures: [String] = []
    /// A turn-off did not end everything yet: Retry finishes it (R09). The wish stays off either way.
    public var cleanupPending = false

    public init(registered: [String] = [], failures: [String] = [], cleanupPending: Bool = false) {
        self.registered = registered
        self.failures = failures
        self.cleanupPending = cleanupPending
    }

    public var succeeded: Bool { failures.isEmpty && !registered.isEmpty }

    /// Takes in what retiring the registration of computer `name` did.
    public mutating func add(_ outcome: RelayRetireOutcome, for name: String) {
        failures += outcome.failureLines(for: name)
        if !outcome.isComplete { cleanupPending = true }
    }
}

public enum RelayPushPlan {
    /// The computers that push through the relay: their daemon lists the feature and is in relay mode.
    public static func usesRelay(_ machine: Machine?) -> Bool {
        guard let machine else { return false }
        return machine.supports(.pushRelay) && machine.pushMode == .relay
    }

    /// The existing registration when it still fits this setup; nil when a new one is needed (another relay, another push address).
    public static func reusable(_ existing: RelayLink?, for setup: RelaySetup) -> RelayLink? {
        guard let existing, existing.relayUrl == setup.relayURL.absoluteString,
              existing.apnsToken == setup.apnsToken, existing.environment == setup.environment
        else { return nil }
        return existing
    }

    public static func request(for link: RelayLink, notifications: [NotificationType]) -> PushRelayRequest {
        PushRelayRequest(relayUrl: link.relayUrl, relayId: link.relayId, sendSecret: link.sendSecret, key: link.key, notifications: notifications)
    }
}

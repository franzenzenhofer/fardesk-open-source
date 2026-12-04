import Foundation
import Security

/// One relay registration of this phone for one computer, with the key that seals that computer's pushes.
/// It lives in the keychain shared with the notification extension: the extension finds the key by `relayId`.
public struct RelayLink: Codable, Sendable, Hashable {
    public let machineID: UUID
    public let relayUrl: String
    public let relayId: String
    public let sendSecret: String
    public let key: String
    /// The push address (and its environment) this registration was made for: another one needs a new registration.
    public let apnsToken: String
    public let environment: APNsEnvironment

    public init(machineID: UUID, relayUrl: String, relayId: String, sendSecret: String, key: String, apnsToken: String, environment: APNsEnvironment) {
        self.machineID = machineID
        self.relayUrl = relayUrl
        self.relayId = relayId
        self.sendSecret = sendSecret
        self.key = key
        self.apnsToken = apnsToken
        self.environment = environment
    }
}

public enum RelayKeyVaultError: Error, Equatable, Sendable, LocalizedError {
    case keychain(status: Int32)
    case unreadableItem

    public var errorDescription: String? {
        switch self {
        case .keychain(let status): "Keychain error \(status): \(SecCopyErrorMessageString(status, nil) as String? ?? "unknown error")"
        case .unreadableItem: "A relay key in the keychain could not be read"
        }
    }
}

/// The relay keys in the keychain: one generic password per relay id, readable after the first unlock (the extension runs
/// while the phone is locked) and never synced or backed up. On iOS the app and the extension share it through `accessGroup`.
public struct RelayKeyVault: Sendable {
    public let service: String
    public let accessGroup: String?

    public init(service: String, accessGroup: String? = nil) {
        self.service = service
        self.accessGroup = accessGroup
    }

    private var base: [String: Any] {
        var query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
        if let accessGroup { query[kSecAttrAccessGroup as String] = accessGroup }
        return query
    }

    /// Adds the key, or updates the one already stored under that relay id. Never deletes first: a failed add after a
    /// delete would leave the relay id without a key.
    public func save(_ link: RelayLink) throws {
        let data = try JSONEncoder().encode(link)
        var item = base
        item[kSecAttrAccount as String] = link.relayId
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let added = SecItemAdd(item as CFDictionary, nil)
        guard added == errSecDuplicateItem else { return try check(added) }
        var match = base
        match[kSecAttrAccount as String] = link.relayId
        let changes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        try check(SecItemUpdate(match as CFDictionary, changes as CFDictionary))
    }

    public func link(relayId: String) throws -> RelayLink? {
        var query = base
        query[kSecAttrAccount as String] = relayId
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        try check(status)
        guard let data = result as? Data, let link = try? JSONDecoder().decode(RelayLink.self, from: data) else { throw RelayKeyVaultError.unreadableItem }
        return link
    }

    public func links() throws -> [RelayLink] {
        // Keychain items cannot be listed with their data in one call: list the accounts (relay ids), then read each.
        let relayIds: [String]
        do {
            relayIds = try KeychainAccounts.list(matching: base)
        } catch let failure as KeychainStatusError {
            throw RelayKeyVaultError.keychain(status: failure.status)
        }
        return try relayIds.compactMap { try link(relayId: $0) }
    }

    public func remove(relayId: String) throws {
        var query = base
        query[kSecAttrAccount as String] = relayId
        let status = SecItemDelete(query as CFDictionary)
        if status != errSecItemNotFound { try check(status) }
    }

    private func check(_ status: OSStatus) throws {
        guard status == errSecSuccess else { throw RelayKeyVaultError.keychain(status: status) }
    }
}

extension RelayKeyVault {
    public static let sharedService = "fardesk.relay-keys"

    /// The vault of this app and of its notification extension. On iOS both name the keychain group from their Info.plist
    /// (`FardeskKeychainGroup`); the Mac app has no extension and no group.
    public static func shared(bundle: Bundle = .main) -> RelayKeyVault {
        RelayKeyVault(service: sharedService, accessGroup: SharedKeychainItem.groupOfRunningTarget(bundle: bundle))
    }

    /// What the notification extension shows for a relay push: the opened texts, or nil to leave the generic text
    /// (no relay part, no key for it, a push that does not open, or one that is too old). A sealed push older than 24 hours is
    /// refused; with `seen` (the extension) a push older than the newest one already shown for that relay id is refused too, and
    /// an admitted one becomes the newest (SEC-12).
    public func content(forUserInfo userInfo: [AnyHashable: Any], now: Date = Date(), seen: RelayFreshness? = nil) -> RelayPushContent? {
        guard let envelope = RelayEnvelope(userInfo: userInfo),
              let link = try? link(relayId: envelope.relayId),
              let content = try? RelayPush.open(envelope, key: link.key)
        else { return nil }
        if let seen { return seen.admit(content, relayId: envelope.relayId, now: now) ? content : nil }
        return RelayPush.isFresh(sentAt: content.sentAt, now: now) ? content : nil
    }
}

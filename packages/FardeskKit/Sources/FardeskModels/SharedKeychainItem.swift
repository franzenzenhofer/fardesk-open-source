import Foundation
import Security

/// One generic-password item the app shares with its extensions through a keychain access group: readable after the
/// first unlock (extensions run while the phone is locked), never synced or backed up. Without a group (the Mac app,
/// tests) it is the process's own keychain.
public struct SharedKeychainItem: Sendable {
    public let service: String
    public let account: String
    public let accessGroup: String?

    public init(service: String, account: String, accessGroup: String? = nil) {
        self.service = service
        self.account = account
        self.accessGroup = accessGroup
    }

    /// The keychain group the running target's Info.plist names (`FardeskKeychainGroup`); nil on the Mac and when unset.
    public static func groupOfRunningTarget(bundle: Bundle = .main) -> String? {
        #if os(iOS)
        (bundle.object(forInfoDictionaryKey: "FardeskKeychainGroup") as? String).flatMap { $0.isEmpty ? nil : $0 }
        #else
        nil
        #endif
    }

    private var query: [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account,
        ]
        if let accessGroup { query[kSecAttrAccessGroup as String] = accessGroup }
        return query
    }

    /// The stored data; nil when there is no item. Throws when there is one that cannot be read (the phone was not
    /// unlocked since it started, a keychain error): the caller decides what an unreadable item means.
    public func read() throws -> Data? {
        try KeychainRead.data(query)
    }

    public func write(_ data: Data) throws {
        let status = KeychainWrite.addOrUpdate(query, data: data)
        guard status == errSecSuccess else { throw KeychainStatusError(status: status) }
    }

    public func remove() {
        SecItemDelete(query as CFDictionary)
    }
}

/// The one way the app reads a single generic password.
public enum KeychainRead {
    /// The data of the item `match` names; nil only when there is no such item. Throws `KeychainStatusError`.
    public static func data(_ match: [String: Any]) throws -> Data? {
        var lookup = match
        lookup[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &result)
        return try decode(status: status, result: result)
    }

    /// What the keychain's answer means: a success without data is an error, never a missing item.
    public static func decode(status: OSStatus, result: CFTypeRef?) throws -> Data? {
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess else { throw KeychainStatusError(status: status) }
        guard let data = result as? Data else { throw KeychainStatusError(status: errSecDecode) }
        return data
    }
}

/// The one way the app writes a generic password: add it, or update the one already there. Never delete first: between
/// a delete and the add, and for good when the add fails, the item is missing, so a token is lost or a reader (the
/// notification extension) takes a missing lock snapshot for "not locked". An update that fails keeps the old value.
public enum KeychainWrite {
    /// Stores `data` in the item `match` names (class, service, account, access group), readable after the first unlock
    /// and never synced or backed up. Returns the keychain's status.
    public static func addOrUpdate(_ match: [String: Any], data: Data) -> OSStatus {
        let attributes: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]
        let added = SecItemAdd(match.merging(attributes) { _, new in new } as CFDictionary, nil)
        guard added == errSecDuplicateItem else { return added }
        return SecItemUpdate(match as CFDictionary, attributes as CFDictionary)
    }
}

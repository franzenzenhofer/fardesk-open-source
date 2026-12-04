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

    public func read() -> Data? {
        var lookup = query
        lookup[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(lookup as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    public func write(_ data: Data) throws {
        SecItemDelete(query as CFDictionary)
        var item = query
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        guard status == errSecSuccess else { throw KeychainStatusError(status: status) }
    }

    public func remove() {
        SecItemDelete(query as CFDictionary)
    }
}

import Foundation
import Security

/// A keychain call that failed, with the status the keychain gave.
public struct KeychainStatusError: Error, Equatable, Sendable {
    public let status: Int32
}

public enum KeychainAccounts {
    /// The account names of every generic password that matches `base` (class, service, access group); none is not an error.
    public static func list(matching base: [String: Any]) throws -> [String] {
        var query = base
        query[kSecReturnAttributes as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitAll
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess else { throw KeychainStatusError(status: status) }
        let items = result as? [[String: Any]] ?? []
        return items.compactMap { $0[kSecAttrAccount as String] as? String }
    }
}

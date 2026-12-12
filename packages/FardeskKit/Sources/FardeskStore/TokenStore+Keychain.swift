import FardeskModels
import Foundation
import Security

public enum TokenStoreError: Error, Equatable, Sendable, LocalizedError {
    case keychain(status: Int32)
    case corruptTokenFile(path: String)

    public var errorDescription: String? {
        switch self {
        case .keychain(let status):
            let text = SecCopyErrorMessageString(status, nil) as String? ?? "unknown error"
            return "Keychain error \(status): \(text)"
        case .corruptTokenFile(let path):
            return "The token file \(path) is not valid JSON"
        }
    }
}

extension TokenStore {
    /// Generic passwords in the keychain, one item per machine id under `service`, readable after
    /// the first unlock and never synced or backed up off the device.
    ///
    /// macOS uses the file-based login keychain: the data-protection keychain needs a signed
    /// entitlement and fails with -34018 in an unsigned `swift test` binary. iOS only has the
    /// data-protection keychain, which the same query addresses.
    public static func keychain(service: String) -> TokenStore {
        let keychain = Keychain(service: service)
        return TokenStore(
            load: { try keychain.read(account: $0.uuidString).map { String(decoding: $0, as: UTF8.self) } },
            save: { try keychain.write(Data($0.utf8), account: $1.uuidString) },
            delete: { try keychain.remove(account: $0.uuidString) },
            storedMachineIDs: { try keychain.accounts().compactMap(UUID.init(uuidString:)) },
            deleteAll: { try keychain.removeAll() }
        )
    }
}

/// The generic passwords of one service, one per account: the tokens and the machine-list mirror share it.
struct Keychain: Sendable {
    let service: String

    private var base: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service]
    }

    private func query(_ account: String) -> [String: Any] {
        var query = base
        query[kSecAttrAccount as String] = account
        return query
    }

    func read(account: String) throws -> Data? {
        var lookup = query(account)
        lookup[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(lookup as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        try check(status)
        return result as? Data
    }

    func write(_ data: Data, account: String) throws {
        try check(KeychainWrite.addOrUpdate(query(account), data: data))
    }

    func remove(account: String) throws {
        let status = SecItemDelete(query(account) as CFDictionary)
        if status != errSecItemNotFound { try check(status) }
    }

    /// One delete removes every match on iOS, but only one item in the Mac's file keychain: repeat until none is left.
    func removeAll() throws {
        while true {
            let status = SecItemDelete(base as CFDictionary)
            if status == errSecItemNotFound { return }
            try check(status)
        }
    }

    func accounts() throws -> [String] {
        do {
            return try KeychainAccounts.list(matching: base)
        } catch let failure as KeychainStatusError {
            throw TokenStoreError.keychain(status: failure.status)
        }
    }

    private func check(_ status: OSStatus) throws {
        guard status == errSecSuccess else { throw TokenStoreError.keychain(status: status) }
    }
}

import FardeskModels
import Foundation
import Security

/// A copy of the machine list in the Keychain. The tokens already survive deleting the app; the list lived only in
/// Application Support and did not, so a reinstall kept logins without any machine to use them on. The list holds
/// only addresses and names (no secret). Same class as the tokens: readable after the first unlock, never synced.
public struct MachineListMirror: Sendable {
    public static let account = "machine-list"

    public let service: String

    public init(service: String) {
        self.service = service
    }

    /// The saved list, or nil when there is none.
    public func load() throws -> MachineList? {
        var query = base
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return nil }
        try check(status)
        guard let data = result as? Data else { return nil }
        return try JSONDecoder().decode(MachineList.self, from: data)
    }

    /// Replaces the saved list; a list that names no machine and no hub deletes it instead.
    public func save(_ list: MachineList) throws {
        guard !list.isBlank else { return try delete() }
        try delete()
        var item = base
        item[kSecValueData as String] = try JSONEncoder().encode(list)
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        try check(SecItemAdd(item as CFDictionary, nil))
    }

    public func delete() throws {
        let status = SecItemDelete(base as CFDictionary)
        if status != errSecItemNotFound { try check(status) }
    }

    private var base: [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: Self.account,
        ]
    }

    private func check(_ status: OSStatus) throws {
        guard status == errSecSuccess else { throw TokenStoreError.keychain(status: status) }
    }
}

extension MachineList {
    /// No machine and no hub: nothing is paired.
    public var isBlank: Bool { endpoints.isEmpty && hub == nil }
}

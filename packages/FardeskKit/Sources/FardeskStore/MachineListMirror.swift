import FardeskModels
import Foundation

/// A copy of the machine list in the Keychain. The tokens already survive deleting the app; the list lived only in
/// Application Support and did not, so a reinstall kept logins without any machine to use them on. The list holds
/// only addresses and names (no secret). One more item next to the tokens, in the same service and class.
public struct MachineListMirror: Sendable {
    public static let account = "machine-list"

    public let service: String

    public init(service: String) {
        self.service = service
    }

    private var keychain: Keychain { Keychain(service: service) }

    /// The saved list, or nil when there is none.
    public func load() throws -> MachineList? {
        guard let data = try keychain.read(account: Self.account) else { return nil }
        return try JSONDecoder().decode(MachineList.self, from: data)
    }

    /// Replaces the saved list; a list that names no machine and no hub deletes it instead.
    public func save(_ list: MachineList) throws {
        guard !list.isBlank else { return try delete() }
        try keychain.write(try JSONEncoder().encode(list), account: Self.account)
    }

    public func delete() throws {
        try keychain.remove(account: Self.account)
    }
}

extension MachineList {
    /// No machine and no hub: nothing is paired.
    public var isBlank: Bool { endpoints.isEmpty && hub == nil }
}

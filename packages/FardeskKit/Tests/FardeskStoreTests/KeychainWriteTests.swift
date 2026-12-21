import FardeskFixtures
import FardeskModels
import FardeskTestDaemon
@testable import FardeskStore
import Foundation
import Security
import Testing

/// When the keychain made the item `service` / `account` (one-second resolution); nil when there is none.
private func creationDate(service: String, account: String) -> Date? {
    let query: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account,
        kSecReturnAttributes as String: true,
    ]
    var result: CFTypeRef?
    guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return nil }
    return (result as? [String: Any])?[kSecAttrCreationDate as String] as? Date
}

/// Writes twice, more than a second apart, and returns the creation date before and after the second write. A write
/// that deletes before it adds makes a new item with a new date; in between, the item was missing.
private func creationDates(service: String, account: String, write: (String) throws -> Void) throws -> (Date?, Date?) {
    try write("first")
    let before = creationDate(service: service, account: account)
    Thread.sleep(forTimeInterval: 1.1)
    try write("second")
    return (before, creationDate(service: service, account: account))
}

/// Keychain writers never delete first (#333): a write over an existing item updates it in place, so a reader (the
/// notification extension, a token refresh) always finds the old or the new value, and a failed write keeps the old one.
/// One thread only: the file keychain of a test run deadlocks when two threads of one process read and write one item.
struct KeychainWriteTests {
    /// A run whose keychain folder is hidden (a sandbox) fails with words before any keychain call, instead of the
    /// system's "Keychain Not Found" dialog on the owner's screen (2026-12-21).
    @Test func aHiddenKeychainFolderStopsTheTestBeforeAnyKeychainCall() throws {
        let emptyHome = TestRunFolder.path("no-keychain-")
        #expect(throws: TestKeychain.Unreachable.self) { try TestKeychain.requireReachable(home: emptyHome) }
        try TestKeychain.requireReachable()
    }

    @Test func theSharedItemIsUpdatedInPlace() throws {
        try TestKeychain.requireReachable()
        let item = SharedKeychainItem(service: "fardesk.test.lock-\(UUID().uuidString)", account: "snapshot")
        defer { item.remove() }
        let (before, after) = try creationDates(service: item.service, account: item.account) { try item.write(Data($0.utf8)) }
        #expect(before != nil && before == after, "the lock snapshot was deleted and added again")
        #expect(try item.read() == Data("second".utf8))
    }

    @Test func aTokenIsUpdatedInPlace() async throws {
        try await StoreSandbox.with { sandbox in
            let (tokens, id) = (sandbox.keychainTokens, UUID())
            let (before, after) = try creationDates(service: sandbox.keychainService, account: id.uuidString) { try tokens.save($0, id) }
            #expect(before != nil && before == after, "the token was deleted and added again")
            #expect(try tokens.load(id) == "second")
        }
    }

    @Test func theMachineListMirrorIsUpdatedInPlace() async throws {
        try await StoreSandbox.with { sandbox in
            let mirror = sandbox.machineMirror
            let (before, after) = try creationDates(service: sandbox.keychainService, account: MachineListMirror.account) { name in
                try mirror.save(MachineList(endpoints: [MachineEndpoint(name: name, url: URL(string: "http://100.64.0.1:7300")!)]))
            }
            #expect(before != nil && before == after, "the machine list was deleted and added again")
            #expect(try mirror.load()?.endpoints.first?.name == "second")
        }
    }
}

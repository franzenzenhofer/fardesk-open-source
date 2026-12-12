import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Security
import Testing

/// #394: a failure that used to vanish in a `try?` is now told: thrown, reported or kept as the first error.
@MainActor
struct DroppedErrorTests {
    /// A folder nobody may write into; the caller makes it writable again so the sandbox can go.
    private func readOnlyFolder(in sandbox: StoreSandbox) throws -> URL {
        let folder = sandbox.root.appending(path: "read-only", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try FileManager.default.setAttributes([.posixPermissions: 0o500], ofItemAtPath: folder.path)
        return folder
    }

    private func writable(_ url: URL) throws {
        try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: url.path)
    }

    @Test func aCoordinatorFileThatCannotBeWrittenThrows() throws {
        let sandbox = try StoreSandbox()
        let folder = try readOnlyFolder(in: sandbox)
        defer { try? writable(folder) }
        let cache = OfflineCache(directory: folder)
        #expect(throws: (any Error).self) { try cache.saveCoordinatorID("c1") }
        #expect(throws: (any Error).self) { try cache.saveCoordinatorSeen(Date()) }
        try writable(folder)
        try cache.saveCoordinatorID("c1")
        #expect(cache.loadCoordinatorID() == "c1")
        try cache.saveCoordinatorID(nil)
        #expect(cache.loadCoordinatorID() == nil)
    }

    @Test func anUnreadableTokenFileThrowsItsOwnErrorNotInvalidJSON() throws {
        let sandbox = try StoreSandbox()
        let url = sandbox.root.appending(path: "tokens.json")
        try Data("{}".utf8).write(to: url)
        try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: url.path)
        defer { try? FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path) }
        let store = TokenStore.file(url: url)
        do {
            _ = try store.load(UUID())
            Issue.record("an unreadable file must throw")
        } catch {
            #expect(error as? TokenStoreError != .corruptTokenFile(path: url.path), "\(error)")
        }
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        try Data("not json".utf8).write(to: url)
        #expect(throws: TokenStoreError.corruptTokenFile(path: url.path)) { try store.load(UUID()) }
    }

    @Test func turningTheRelayOffWithAnUnreadableKeySaysSo() async throws {
        try await StoreSandbox.with { sandbox in
            let vault = RelayKeyVault(service: "fardesk.test.relay-off.\(UUID().uuidString)")
            let item: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: vault.service,
                kSecAttrAccount as String: "r1", kSecValueData as String: Data("not a link".utf8),
            ]
            #expect(SecItemAdd(item as CFDictionary, nil) == errSecSuccess)
            defer { SecItemDelete([kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: vault.service] as CFDictionary) }
            let model = AppModel(configuration: sandbox.configuration())
            let report = await model.stopRelayPush(vault: vault)
            #expect(report.failures.count == 1, "the keys could not be read: the owner hears it")
            #expect(report.cleanupPending && !report.succeeded, "nothing is known to be removed: Retry stays (R09)")
            #expect(model.relayCleanup == report, "Settings shows the same report")
        }
    }
}

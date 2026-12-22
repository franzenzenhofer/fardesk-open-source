import FardeskFixtures
@testable import FardeskModels
@testable import FardeskStore
import Foundation
import Security
import Testing

/// #542: both keychain stores read one item the same way: "no item" is only a genuinely absent one.
struct KeychainReadTests {
    @Test func aSuccessThatHandsBackNoDataIsAnErrorNotAMissingItem() {
        #expect(throws: KeychainStatusError(status: errSecDecode)) {
            try KeychainRead.decode(status: errSecSuccess, result: "text" as CFString)
        }
        #expect(throws: KeychainStatusError(status: errSecDecode)) {
            try KeychainRead.decode(status: errSecSuccess, result: nil)
        }
    }

    @Test func onlyAMissingItemIsNilAndAnErrorKeepsItsStatus() throws {
        #expect(try KeychainRead.decode(status: errSecItemNotFound, result: nil) == nil)
        #expect(try KeychainRead.decode(status: errSecSuccess, result: Data("a".utf8) as CFData) == Data("a".utf8))
        #expect(throws: KeychainStatusError(status: errSecInteractionNotAllowed)) {
            try KeychainRead.decode(status: errSecInteractionNotAllowed, result: nil)
        }
    }

    @Test func theSharedItemReadsMissingWrittenAndOverwritten() throws {
        try TestKeychain.requireReachable()
        let item = SharedKeychainItem(service: "fardesk.test.read-\(UUID().uuidString)", account: "snapshot")
        defer { item.remove() }
        #expect(try item.read() == nil)
        try item.write(Data("first".utf8))
        #expect(try item.read() == Data("first".utf8))
        try item.write(Data("second".utf8))
        #expect(try item.read() == Data("second".utf8))
    }

    @Test func theTokenStoreReadsMissingWrittenAndOverwritten() throws {
        try TestKeychain.requireReachable()
        let tokens = TokenStore.keychain(service: "fardesk.test.read-\(UUID().uuidString)")
        let id = UUID()
        defer { try? tokens.deleteAll() }
        #expect(try tokens.load(id) == nil)
        try tokens.save("first", id)
        #expect(try tokens.load(id) == "first")
        try tokens.save("second", id)
        #expect(try tokens.load(id) == "second")
    }
}

import FardeskModels
import Foundation
import Testing

private func link(_ relayId: String, machine: UUID = UUID(), key: String) -> RelayLink {
    RelayLink(machineID: machine, relayUrl: "https://relay.example.com", relayId: relayId, sendSecret: String(repeating: "s", count: 43), key: key, apnsToken: "ab12", environment: .sandbox)
}

/// The real keychain, under a service of its own that every test empties again.
/// The send time of the sealed vector push, and the vector itself.
private let sealedAt = Date(timeIntervalSince1970: 1_795_500_000)
private let sealedCiphertext = "NY-CWKKa7wFURsaQtokruqwW7UdVD8-ntr6CiIAGmbChFABOFqQdLYhOncV5dfBMBVDpDIHJUzXZ_JAOw2IeySXhfXBrNBh8IH7rjYMTjHvarJhXl9agUtSr2AdIADTxIUI1NSLuzpY5rYmrLd1s_dqvfOEQ1UxaXj3qUBXxJM8pPxn66hrD-jzRwDAyoEdaz-d-OeyB_lY9dUcyJycRSBYN57aE-wA17k9c30e4COJLlz3C"

struct RelayKeyVaultTests {
    private func withVault(_ body: (RelayKeyVault) throws -> Void) throws {
        let vault = RelayKeyVault(service: "fardesk.relay-tests.\(UUID().uuidString)")
        defer { for stored in (try? vault.links()) ?? [] { try? vault.remove(relayId: stored.relayId) } }
        try body(vault)
    }

    /// Saves the link of the sealed vector push and returns it with the userInfo of that push.
    private func saveSealedLink(in vault: RelayKeyVault) throws -> (RelayLink, [AnyHashable: Any]) {
        let known = link("Zk3vQ9mT2xLp7WcR5nYb8H", key: "QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE")
        try vault.save(known)
        return (known, ["e": ["r": known.relayId, "n": "AAECAwQFBgcICQoL", "k": "PERMISSION", "c": sealedCiphertext]])
    }

    @Test func savesFindsReplacesAndRemovesALinkByItsRelayId() throws {
        try withVault { vault in
            let first = link("Zk3vQ9mT2xLp7WcR5nYb8H", key: "key-one")
            try vault.save(first)
            #expect(try vault.link(relayId: first.relayId) == first)
            let replaced = link(first.relayId, machine: first.machineID, key: "key-two")
            try vault.save(replaced)
            #expect(try vault.links() == [replaced])
            try vault.remove(relayId: first.relayId)
            try vault.remove(relayId: first.relayId)
            #expect(try vault.link(relayId: first.relayId) == nil)
            #expect(try vault.links().isEmpty)
        }
    }

    @Test func servicesAreIsolatedFromEachOther() throws {
        try withVault { first in
            try withVault { second in
                try first.save(link("Zk3vQ9mT2xLp7WcR5nYb8H", key: "a"))
                #expect(try second.link(relayId: "Zk3vQ9mT2xLp7WcR5nYb8H") == nil)
            }
        }
    }

    @Test func theExtensionOpensAPushWithTheKeyOfItsRelayIdOnly() throws {
        try withVault { vault in
            let (known, userInfo) = try saveSealedLink(in: vault)
            #expect(vault.content(forUserInfo: userInfo, now: sealedAt)?.title == "Deploy")
            var otherRelay = userInfo
            otherRelay["e"] = ["r": "Yj2uP8lS1wKo6VbQ4mXa7G", "n": "AAECAwQFBgcICQoL", "k": "DONE", "c": "AAAA"]
            #expect(vault.content(forUserInfo: otherRelay, now: sealedAt) == nil)
            #expect(vault.content(forUserInfo: ["aps": [:]]) == nil)
        }
    }

    @Test func aSealedPushOlderThanADayOrThanTheNewestShownKeepsTheGenericText() throws {
        try withVault { vault in
            let (known, userInfo) = try saveSealedLink(in: vault)
            let seen = RelayFreshness(defaults: UserDefaults(suiteName: "fardesk.test.\(UUID().uuidString)")!)
            #expect(vault.content(forUserInfo: userInfo, now: sealedAt.addingTimeInterval(RelayPush.maxAge + 1)) == nil)
            #expect(vault.content(forUserInfo: userInfo, now: sealedAt.addingTimeInterval(RelayPush.maxAge)) != nil)
            #expect(vault.content(forUserInfo: userInfo, now: sealedAt, seen: seen) != nil)
            #expect(seen.newest(relayId: known.relayId) == 1_795_500_000)
            // The same push again is not older than the newest one: it still shows. An older one, replayed later, does not.
            #expect(vault.content(forUserInfo: userInfo, now: sealedAt, seen: seen) != nil)
            seen.admit(RelayPushContent(title: "New", body: "b", threadId: "t", category: "DONE", data: [:], sentAt: 1_795_500_500), relayId: known.relayId, now: sealedAt.addingTimeInterval(500))
            #expect(vault.content(forUserInfo: userInfo, now: sealedAt.addingTimeInterval(600), seen: seen) == nil)
            seen.forget(relayId: known.relayId)
            #expect(seen.newest(relayId: known.relayId) == nil)
        }
    }

    @Test func describesAKeychainFailure() {
        #expect(RelayKeyVaultError.keychain(status: -25300).errorDescription?.contains("-25300") == true)
        #expect(RelayKeyVaultError.unreadableItem.errorDescription != nil)
    }
}

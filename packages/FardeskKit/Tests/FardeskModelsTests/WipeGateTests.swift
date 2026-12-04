import FardeskModels
import Foundation
import Testing

/// SEC-08: a push may wipe the app only when it is authentic. The rule, then the same rule on a real keychain vault.
struct WipeGateTests {
    private func sealed(_ data: [String: String]) -> RelayPushContent {
        RelayPushContent(title: "t", body: "b", threadId: "s1", category: "DONE", data: data, sentAt: 1_795_500_000)
    }

    @Test func aSealedWipeWipesEvenWhenTheOuterPartSaysNothing() {
        #expect(WipeGate.decide(outerCommand: nil, hasRelayLink: true, sealed: sealed(["command": "wipe"])))
    }

    @Test func aSealedPushWithoutACommandDoesNotWipeWhateverTheOuterPartSays() {
        #expect(!WipeGate.decide(outerCommand: "wipe", hasRelayLink: true, sealed: sealed([:])))
        #expect(!WipeGate.decide(outerCommand: "wipe", hasRelayLink: false, sealed: sealed(["command": "other"])))
    }

    @Test func anOuterWipeIsIgnoredAsSoonAsAnyRelayLinkExists() {
        #expect(!WipeGate.decide(outerCommand: "wipe", hasRelayLink: true, sealed: nil))
    }

    @Test func anOuterWipeCountsInDirectModeWithoutRelayLinks() {
        #expect(WipeGate.decide(outerCommand: "wipe", hasRelayLink: false, sealed: nil))
        #expect(!WipeGate.decide(outerCommand: "sleep", hasRelayLink: false, sealed: nil))
        #expect(!WipeGate.decide(outerCommand: nil, hasRelayLink: false, sealed: nil))
    }

    @Test func appliedToDeliveredPushesOnARealVault() throws {
        let vault = RelayKeyVault(service: "fardesk.test.wipe.\(UUID().uuidString)")
        defer { try? vault.links().forEach { try vault.remove(relayId: $0.relayId) } }
        let outer: [AnyHashable: Any] = ["command": "wipe"]
        #expect(WipeGate.allows(userInfo: outer, vault: vault))
        try vault.save(RelayLink(
            machineID: UUID(), relayUrl: "https://relay.example.com", relayId: "Zk3vQ9mT2xLp7WcR5nYb8H",
            sendSecret: "s", key: "QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE", apnsToken: "aa", environment: .sandbox
        ))
        #expect(!WipeGate.allows(userInfo: outer, vault: vault))
        let bogus: [AnyHashable: Any] = ["command": "wipe", "e": ["r": "Zk3vQ9mT2xLp7WcR5nYb8H", "n": "AAAA", "k": "DONE", "c": "AAAA"]]
        #expect(!WipeGate.allows(userInfo: bogus, vault: vault))
    }
}

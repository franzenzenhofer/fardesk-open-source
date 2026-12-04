import FardeskModels
import Foundation
import Testing

/// The vector below is produced by the daemon's code (daemon/fardeskd/test/support/relayVector.ts, checked there against
/// `encryptForRelay`): same key, relay id, nonce and ciphertext. Change both or neither.
private enum Vector {
    static let key = "QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE"
    static let relayId = "Zk3vQ9mT2xLp7WcR5nYb8H"
    static let nonce = "AAECAwQFBgcICQoL"
    static let ciphertext =
        "NY-CWKKa7wFURsaQtokruqwW7UdVD8-ntr6CiIAGmbChFABOFqQdLYhOncV5dfBMBVDpDIHJUzXZ_JAOw2IeySXhfXBrNBh8IH7rjYMTjHvarJhXl9agUtSr2AdIADTxIUI1NSLuzpY5rYmrLd1s_dqvfOEQ1UxaXj3qUBXxJM8pPxn66hrD-jzRwDAyoEdaz-d-OeyB_lY9dUcyJycRSBYN57aE-wA17k9c30e4COJLlz3C"
    static var envelope: RelayEnvelope { RelayEnvelope(relayId: relayId, nonce: nonce, ciphertext: ciphertext, kind: "PERMISSION") }
}

struct RelayPushTests {
    @Test func opensWhatTheDaemonSealed() throws {
        let content = try RelayPush.open(Vector.envelope, key: Vector.key)
        #expect(content == RelayPushContent(
            title: "Deploy", body: "Bash: npm test", threadId: "s1", category: "PERMISSION",
            data: ["sessionId": "s1", "requestId": "r1", "machine": "Studio"],
            sentAt: 1_795_500_000
        ))
    }

    @Test func refusesTheWrongKeyTheWrongRelayIdAndAChangedText() {
        let otherKey = RelayPush.newKey()
        #expect(throws: RelayPushError.cannotOpen) { try RelayPush.open(Vector.envelope, key: otherKey) }
        let otherRelay = RelayEnvelope(relayId: "A" + Vector.relayId.dropFirst(), nonce: Vector.nonce, ciphertext: Vector.ciphertext, kind: "PERMISSION")
        #expect(throws: RelayPushError.cannotOpen) { try RelayPush.open(otherRelay, key: Vector.key) }
        let flipped = RelayEnvelope(relayId: Vector.relayId, nonce: Vector.nonce, ciphertext: "A" + Vector.ciphertext.dropFirst(), kind: "PERMISSION")
        #expect(throws: RelayPushError.cannotOpen) { try RelayPush.open(flipped, key: Vector.key) }
    }

    @Test func refusesAKeyOrEnvelopeThatIsNotWhatItShouldBe() {
        #expect(throws: RelayPushError.badKey) { try RelayPush.open(Vector.envelope, key: "AAAA") }
        #expect(throws: RelayPushError.badKey) { try RelayPush.open(Vector.envelope, key: "not base64url!") }
        let noNonce = RelayEnvelope(relayId: Vector.relayId, nonce: "***", ciphertext: Vector.ciphertext, kind: "DONE")
        #expect(throws: RelayPushError.badEnvelope) { try RelayPush.open(noNonce, key: Vector.key) }
        let tooShort = RelayEnvelope(relayId: Vector.relayId, nonce: Vector.nonce, ciphertext: "AAAA", kind: "DONE")
        #expect(throws: RelayPushError.badEnvelope) { try RelayPush.open(tooShort, key: Vector.key) }
    }

    @Test func makesNewKeysOf256BitsAndNeverTheSameTwice() throws {
        let first = RelayPush.newKey()
        let second = RelayPush.newKey()
        #expect(first != second)
        #expect(try #require(Base64URL.decode(first)).count == 32)
        #expect(first.count == 43)
    }

    @Test func readsTheEnvelopeFromADeliveredNotification() throws {
        let userInfo: [AnyHashable: Any] = [
            "aps": ["alert": ["title": "Fardesk", "body": "A session needs you"]],
            "e": ["r": Vector.relayId, "c": Vector.ciphertext, "n": Vector.nonce, "k": "PERMISSION"],
        ]
        #expect(RelayEnvelope(userInfo: userInfo) == Vector.envelope)
        #expect(RelayEnvelope(userInfo: ["aps": [:]]) == nil)
        #expect(RelayEnvelope(userInfo: ["e": ["r": Vector.relayId]]) == nil)
    }

    @Test func roundTripsBase64URLWithoutPadding() throws {
        let bytes = Data([0xfb, 0xff, 0xfe, 0x00, 0x01])
        let text = Base64URL.encode(bytes)
        #expect(!text.contains("+") && !text.contains("/") && !text.contains("="))
        #expect(Base64URL.decode(text) == bytes)
    }

    @Test func decodesAMachineThatSaysHowItPushes() throws {
        let modes: [PushMode] = ["direct", "relay", "off", "carrier-pigeon"].map { PushMode(rawValue: $0) ?? .unknown }
        #expect(modes == [.direct, .relay, .off, .unknown])
    }
}

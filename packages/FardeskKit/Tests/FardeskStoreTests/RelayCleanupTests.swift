import FardeskClient
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The decisions of the relay cleanup (R09) and the order of the relay work (R10), as values.
@MainActor
struct RelayCleanupTests {
    @Test func onlyAnAnswerThatSaysGoneEndsARegistrationAtTheRelay() {
        #expect(RelayCleanup.endedAtRelay(RelayAPIError.refused(status: 403)))
        #expect(RelayCleanup.endedAtRelay(RelayAPIError.refused(status: 410)))
        for status in [429, 500, 502, 503] { #expect(!RelayCleanup.endedAtRelay(RelayAPIError.refused(status: status)), "\(status)") }
        #expect(!RelayCleanup.endedAtRelay(RelayAPIError.transport("offline")))
        #expect(!RelayCleanup.endedAtRelay(CancellationError()))
    }

    @Test func everyFailedStepIsALineAndKeepsTheCleanupPending() {
        let outcome = RelayRetireOutcome(machine: .failed("offline"), relay: .done, keychain: .failed("Keychain error -25300"))
        #expect(!outcome.isComplete)
        #expect(outcome.failureLines(for: "Studio") == [
            "Studio was not told yet (offline)", "Studio: the key on this phone was not removed yet (Keychain error -25300)",
        ])
        var report = RelayReport()
        report.add(outcome, for: "Studio")
        report.add(RelayRetireOutcome(), for: "Laptop")
        #expect(report.cleanupPending)
        #expect(report.failures.count == 2)
        var clean = RelayReport()
        clean.add(RelayRetireOutcome(), for: "Laptop")
        #expect(!clean.cleanupPending && clean.failures.isEmpty)
    }

    @Test func aLocalRemovalThatFailsIsReportedEvenWhenTheRelayAndTheComputerAreDone() {
        var report = RelayReport()
        report.add(RelayRetireOutcome(keychain: .failed("Keychain error -34018")), for: "Studio")
        #expect(report.cleanupPending)
        #expect(report.failures == ["Studio: the key on this phone was not removed yet (Keychain error -34018)"])
    }

    @Test func aRetiringLinkKeepsItsProgressThroughTheKeychainFormat() throws {
        let link = RelayLink(
            machineID: UUID(), relayUrl: "https://relay.example.com", relayId: "Zk3vQ9mT2xLp7WcR5nYb8H", sendSecret: String(repeating: "s", count: 43),
            key: String(repeating: "k", count: 43), apnsToken: "ab12", environment: .sandbox
        )
        #expect(!link.isRetiring)
        let retiring = link.retiring(RelayRetirement(machineForgot: false, relayUnregistered: true))
        let decoded = try JSONDecoder().decode(RelayLink.self, from: JSONEncoder().encode(retiring))
        #expect(decoded.retirement == RelayRetirement(machineForgot: false, relayUnregistered: true))
        #expect(decoded.isRetiring && !(decoded.retirement?.isComplete ?? true))
        // A link stored by an older app has no retirement: it reads as an active one.
        let fields: [String: String] = [
            "machineID": link.machineID.uuidString, "relayUrl": link.relayUrl, "relayId": link.relayId, "sendSecret": link.sendSecret,
            "key": link.key, "apnsToken": link.apnsToken, "environment": "sandbox",
        ]
        let older = try JSONEncoder().encode(fields)
        try #expect(JSONDecoder().decode(RelayLink.self, from: older) == link)
    }

    @Test func relayWorkRunsInTheOrderItWasAskedForAndATurnOffMakesEarlierWorkStale() async {
        let work = RelayWork()
        var order: [String] = []
        let asked = work.generation
        let first = Task { await work.run { order.append("first"); await Task.yield(); order.append("first done"); return 1 } }
        let second = Task { await work.run { order.append("second"); return 2 } }
        work.invalidate()
        #expect(!work.isCurrent(asked))
        #expect(await first.value == 1)
        #expect(await second.value == 2)
        #expect(order == ["first", "first done", "second"])
        #expect(!work.isWorking)
    }
}

import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #337: a second pairing call while the first one runs (a double tap, a scan and a paste) waits for that pairing and
/// reports its outcome. Before, it came back at once with no error, and the pairing screen said "paired" and closed.
@MainActor
struct PairingInFlightTests {
    private nonisolated static let refusal = "this code was used already"

    /// Whether a call came back, read on the main actor while it may still run.
    private final class Ended {
        var yes = false
    }

    /// A computer whose code exchange answers, with a refusal, only once the test lets it. A fixed delay here made the
    /// test depend on the main actor's speed: with other suites in parallel the poll woke after the answer (2026-12-21).
    private static func heldExchange(until release: DispatchSemaphore) throws -> LocalHTTPServer {
        try LocalHTTPServer { _ in
            release.wait()
            release.signal()
            return LocalHTTPResponse(status: "400 Bad Request", body: Data(#"{"error":{"code":"invalid_request","message":"\#(refusal)"}}"#.utf8))
        }
    }

    /// How often a code was exchanged at this computer. Only these requests count: the port may have belonged to another
    /// test's computer a moment ago, and that test's app may still ask there.
    private nonisolated static func exchanges(_ machine: LocalHTTPServer) -> Int { machine.requests.count { $0.path == "/v1/auth/pair" } }

    /// The body of a successful `POST /v1/auth/pair` answer: a token and a machine, no peers.
    private nonisolated static let pairedAnswer = Data(#"""
    {"token":"token-other","deviceId":"dev_other","machine":{"contractVersion":4,"name":"Other Mac","hostname":"other-mac.local","os":"macos","version":"4.2.0","claudeVersion":"2.4.1","sessionsCount":0,"models":[],"ghosttyAutomation":"ok","allowBypass":true,"coordinatorEnabled":true,"homes":[".claude"],"tailscale":{"state":"running"},"features":[]},"peers":[]}
    """#.utf8)

    /// A computer whose code exchange answers at once with a successful login.
    private static func successfulExchange() throws -> LocalHTTPServer {
        try LocalHTTPServer { _ in LocalHTTPResponse(status: "200 OK", body: pairedAnswer) }
    }

    @Test func aSecondCallWaitsForTheRunningPairingAndReportsItsOutcome() async throws {
        let release = DispatchSemaphore(value: 0)
        let machine = try Self.heldExchange(until: release)
        try await machine.start()
        defer {
            release.signal()
            machine.stop()
        }
        try await StoreSandbox.with { sandbox in
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            let link = try PairingLinks.make(url: try #require(URL(string: "http://127.0.0.1:\(machine.port)")), name: "box", code: String(repeating: "ab12cd34", count: 4))
            let first = Task { await model.pair(link: link) }
            let reached = try await waitUntil { Self.exchanges(machine) == 1 }
            #expect(reached, "the first pairing is exchanging its code")
            let ended = Ended()
            let secondCall = Task {
                let outcome = await model.pair(link: link)
                ended.yes = true
                return outcome
            }
            try await Task.sleep(for: .milliseconds(300))
            #expect(!ended.yes, "the second call waits while the first pairing still exchanges its code")
            release.signal()
            let second = await secondCall.value
            #expect(second != .paired && second.failure?.contains(Self.refusal) == true, "and reports what the first one got")
            #expect(await first.value == second)
            #expect(model.loginError == second.failure)
            #expect(Self.exchanges(machine) == 1, "the one-time code went once")
            model.stop()
        }
    }

    /// #533: a second pairing for a *different* link while the first runs must not inherit the first one's outcome. It is
    /// told it is busy, its code is not spent, and retrying it later pairs its own destination.
    @Test func aDifferentLinkWhileOneRunsGetsBusyAndRetriesToPairItsOwnMachine() async throws {
        let release = DispatchSemaphore(value: 0)
        let slowMachine = try Self.heldExchange(until: release)
        try await slowMachine.start()
        defer {
            release.signal()
            slowMachine.stop()
        }
        let otherMachine = try Self.successfulExchange()
        try await otherMachine.start()
        defer { otherMachine.stop() }
        try await StoreSandbox.with { sandbox in
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            let slowURL = try #require(URL(string: "http://127.0.0.1:\(slowMachine.port)"))
            let otherURL = try #require(URL(string: "http://127.0.0.1:\(otherMachine.port)"))
            let firstLink = try PairingLinks.make(url: slowURL, name: "box", code: String(repeating: "ab12cd34", count: 4))
            let otherLink = try PairingLinks.make(url: otherURL, name: "other", code: String(repeating: "cd34ab12", count: 4))

            let first = Task { await model.pair(link: firstLink) }
            let reached = try await waitUntil { Self.exchanges(slowMachine) == 1 }
            #expect(reached, "the first pairing is exchanging its code")

            let busy = await model.pair(link: otherLink)
            #expect(busy == .busy, "a different link is told it is busy, not the first one's outcome: \(busy)")
            #expect(model.loginError == nil, "the running pairing's failure is not yet known, so none is shared")
            #expect(Self.exchanges(otherMachine) == 0, "the other link's code never went while the first one ran")

            release.signal()
            let firstOutcome = await first.value
            #expect(firstOutcome != .paired && firstOutcome.failure?.contains(Self.refusal) == true, "the first pairing ends with its own refusal")

            let retry = await model.pair(link: otherLink)
            #expect(retry == .paired, "retrying the other link pairs its own machine: \(retry)")
            #expect(model.machines.endpoints.map(\.name) == ["other"], "the intended destination is stored, not the slow one")
            #expect(model.machines.endpoints.first?.url == otherURL)
            model.stop()
        }
    }
}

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

    /// A computer whose code exchange answers after a while, with a refusal.
    private static func slowExchange() throws -> LocalHTTPServer {
        try LocalHTTPServer { _ in
            Thread.sleep(forTimeInterval: 1.5)
            return LocalHTTPResponse(status: "400 Bad Request", body: Data(#"{"error":{"code":"invalid_request","message":"\#(refusal)"}}"#.utf8))
        }
    }

    @Test func aSecondCallWaitsForTheRunningPairingAndReportsItsOutcome() async throws {
        let machine = try Self.slowExchange()
        try await machine.start()
        defer { machine.stop() }
        try await StoreSandbox.with { sandbox in
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            let link = try PairingLinks.make(url: try #require(URL(string: "http://127.0.0.1:\(machine.port)")), name: "box", code: String(repeating: "ab12cd34", count: 4))
            let first = Task { await model.pair(link: link) }
            let reached = try await waitUntil { machine.requests.count == 1 }
            #expect(reached, "the first pairing is exchanging its code")
            let started = ContinuousClock.now
            let second = await model.pair(link: link)
            let waited = started.duration(to: .now)
            #expect(waited > .seconds(1), "the second call came back only when the first pairing ended, after \(waited)")
            #expect(second != .paired && second.failure?.contains(Self.refusal) == true, "and reports what the first one got")
            #expect(await first.value == second)
            #expect(model.loginError == second.failure)
            #expect(machine.requests.count == 1, "the one-time code went once")
            model.stop()
        }
    }
}

@testable import FardeskClient
import Foundation
import Testing

/// For a moment after the phone wakes or changes its network, the system refuses a request to a tailnet address
/// before any connection, with its transport-security error (seen on a phone, 2026-12-02: five times in 40 minutes,
/// each within 40 ms, on an address that answered seconds before and after). Nothing was sent, so the same request
/// is tried again; the user never reads the system's sentence.
struct TunnelRefusalTests {
    private static let refused = URLError(.appTransportSecurityRequiresSecureConnection)

    private actor Calls {
        var count = 0
        var pauses: [Duration] = []
        func next() -> Int {
            count += 1
            return count
        }
        func paused(_ pause: Duration) { pauses.append(pause) }
    }

    @Test func aRefusalBeforeTheConnectionIsTriedAgainAndTheAnswerComes() async throws {
        let calls = Calls()
        let answer = try await TunnelRefusal.retrying(sleep: { await calls.paused($0) }, operation: {
            if await calls.next() < 3 { throw Self.refused }
            return "answer"
        })
        #expect(answer == "answer")
        #expect(await calls.count == 3)
        #expect(await calls.pauses == Array(TunnelRefusal.pauses.prefix(2)))
    }

    /// How often a request that always fails with `error` is tried, and how often it paused.
    private func tries(alwaysFailingWith error: URLError) async -> (calls: Int, pauses: Int) {
        let calls = Calls()
        await #expect(throws: URLError.self) {
            try await TunnelRefusal.retrying(sleep: { await calls.paused($0) }, operation: { () async throws -> String in
                _ = await calls.next()
                throw error
            })
        }
        return (await calls.count, await calls.pauses.count)
    }

    @Test func aRefusalThatStaysEndsAfterTheLastPauseWithTheSameError() async {
        let result = await tries(alwaysFailingWith: Self.refused)
        #expect(result.calls == TunnelRefusal.pauses.count + 1)
        #expect(result.pauses == TunnelRefusal.pauses.count)
    }

    @Test func anyOtherErrorIsNotTriedAgain() async {
        let result = await tries(alwaysFailingWith: URLError(.timedOut))
        #expect(result.calls == 1)
        #expect(result.pauses == 0)
    }

    @Test func theUserReadsPlainWordsNotTheSystemsSentence() {
        let text = FardeskAPIError.transport(Self.refused).errorDescription ?? ""
        #expect(text == TunnelRefusal.notice)
        #expect(!text.contains("Transport Security") && !text.contains("secure connection"))
        // Every other transport error keeps the system's own words.
        #expect(FardeskAPIError.transport(URLError(.timedOut)).errorDescription == URLError(.timedOut).localizedDescription)
    }
}

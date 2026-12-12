import FardeskClient
import FardeskFixtures
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A computer that shows a pairing window and fails the status polls the test names (counted from 1).
private final class FlakyPairWindow: @unchecked Sendable {
    private let lock = NSLock()
    private var polls = 0
    private let failing: Set<Int>

    init(failing: Set<Int>) { self.failing = failing }

    var pollCount: Int { lock.withLock { polls } }

    func answer(_ request: LocalHTTPRequest) -> LocalHTTPResponse {
        if request.path.hasPrefix("/v1/auth/pair-code") {
            return LocalHTTPResponse(body: Data(#"{"code":"abc","expiresAt":"2099-01-01T00:00:00.000Z","link":"fardesk://pair?d=abc"}"#.utf8))
        }
        guard request.path.hasPrefix("/v1/auth/pair-window?") else {
            return LocalHTTPResponse(body: Data(#"{"ok":true}"#.utf8))
        }
        let poll = lock.withLock { polls += 1; return polls }
        guard !failing.contains(poll) else {
            return LocalHTTPResponse(status: "503 Service Unavailable", body: Data(#"{"error":{"code":"unavailable","message":"busy"}}"#.utf8))
        }
        return LocalHTTPResponse(body: Data(#"{"state":"open","expiresAt":"2099-01-01T00:00:00.000Z","paired":null}"#.utf8))
    }
}

/// SSR-4: one dropped status poll (a Wi-Fi handover, one timeout) must not close a code the other device may be
/// scanning; only a computer that stops answering ends the window.
@MainActor
struct PairOtherDevicePollTests {
    private func withSession(failing: Set<Int>, _ body: @MainActor (PairOtherDeviceSession, FlakyPairWindow) async throws -> Void) async throws {
        let window = FlakyPairWindow(failing: failing)
        let server = try LocalHTTPServer { window.answer($0) }
        try await server.start()
        defer { server.stop() }
        let api = FardeskAPI(baseURL: URL(string: "http://127.0.0.1:\(server.port)")!, token: "t", timeout: 5)
        let session = PairOtherDeviceSession(api: api, pollInterval: .milliseconds(20))
        session.start()
        try await body(session, window)
        await session.stop()
    }

    @Test func oneFailedPollKeepsTheCodeOnScreen() async throws {
        try await withSession(failing: [2]) { session, window in
            try await eventually("five polls", timeout: .seconds(5), every: .milliseconds(20)) { window.pollCount >= 5 }
            guard case .showing = session.phase else {
                Issue.record("the window ended after one failed poll: \(session.phase)")
                return
            }
        }
    }

    @Test func aComputerThatStopsAnsweringEndsTheWindow() async throws {
        try await withSession(failing: Set(1...100)) { session, _ in
            try await waitForPhase(session) { $0.isFinished }
            guard case .ended = session.phase else {
                Issue.record("expected an ended window, got \(session.phase)")
                return
            }
        }
    }
}

import FardeskFixtures
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A computer whose `GET /v1/coordinator` waits until the test lets it answer; every other route is unknown.
private final class LateCoordinator: Sendable {
    let server: LocalHTTPServer
    private let gate: Gate

    init() throws {
        let gate = Gate()
        server = try LocalHTTPServer(concurrent: true) { request in
            guard request.method == "GET", request.path == "/v1/coordinator" else {
                return LocalHTTPResponse(status: "404 Not Found", body: Data(#"{"error":{"code":"not_found","message":"no such route"}}"#.utf8))
            }
            gate.wait()
            return LocalHTTPResponse(body: Data(#"{"sessionId":"old-login-coordinator","status":"idle"}"#.utf8))
        }
        self.gate = gate
    }

    var asked: Bool { server.requests.contains { $0.path == "/v1/coordinator" } }

    func answer() { gate.open() }
}

/// Holds the server's answer until `open()`.
private final class Gate: @unchecked Sendable {
    private let lock = NSLock()
    private var isOpen = false

    func open() { lock.withLock { isOpen = true } }

    func wait() {
        while !lock.withLock({ isOpen }) { Thread.sleep(forTimeInterval: 0.01) }
    }
}

/// SAM-13 (the part row 18.6 handed over): a Coordinator read that is still running during a wipe must not write the
/// old login's Coordinator id to memory or to `coordinator-id.txt` when its answer comes in afterwards.
@MainActor
struct CoordinatorWipeRaceTests {
    @Test func aLateCoordinatorAnswerAfterAWipeLeavesNoId() async throws {
        let machine = try LateCoordinator()
        try await machine.server.start()
        defer {
            machine.answer()
            machine.server.stop()
        }
        try await StoreSandbox.with { sandbox in
            _ = try sandbox.addBox(port: machine.server.port)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            let read = Task { await model.refreshCoordinator() }
            #expect(try await waitUntil { machine.asked })
            model.wipe()
            machine.answer()
            await read.value
            #expect(model.coordinatorSessionID == nil, "the old login's Coordinator stays out of memory")
            #expect(sandbox.cache.loadCoordinatorID() == nil, "and off the disk")
            model.stop()
        }
    }
}

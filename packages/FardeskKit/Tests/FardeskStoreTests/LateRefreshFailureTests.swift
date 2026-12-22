import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Synchronization
import Testing

/// Whether the computer's link is down: every session list request then ends without an answer, also a retried one.
private final class Link: Sendable {
    private let down = Mutex(false)

    var isDown: Bool { down.withLock { $0 } }

    func breaks() { down.withLock { $0 = true } }
}

/// #456: a refresh that loses its connection after the live stream has spoken again says nothing about the machine.
@MainActor
struct LateRefreshFailureTests {
    /// Runs `body` while a refresh of an online machine waits for its session list; `server.release()` answers `answer`.
    private func withHeldRefresh(
        _ answer: LocalHTTPResponse, _ body: (AppModel, UUID, LateAnswerServer, Task<Void, Never>) async throws -> Void
    ) async throws {
        let link = Link()
        let machine = try Fixtures.data("Machine", "macosWithClaude")
        let server = try LateAnswerServer { request in
            if request.path.hasPrefix("/v1/machine") { return LateAnswerServer.json(machine) }
            return link.isDown ? .hangUp : LateAnswerServer.json("[]")
        }
        try await server.asStudio { model, endpoint in
            // The fake computer serves no stream: the test speaks for it.
            model.stop()
            model.apply(try hello(), from: endpoint.id)
            server.hold({ $0.path.hasPrefix("/v1/sessions") }, answering: answer)
            let refresh = Task { await model.refresh(machine: endpoint.id) }
            #expect(try await server.waitUntilHeld(), "the overview read reached the computer")
            if answer.status.isEmpty { link.breaks() }
            try await body(model, endpoint.id, server, refresh)
        }
    }

    private func hello() throws -> StreamEvent {
        .hello(machine: try Fixtures.machine(), sessions: [try Fixtures.session("idleAuto")])
    }

    /// What the live stream does when it delivers `hello`.
    private func streamSaysHello(_ model: AppModel, _ machineID: UUID) throws {
        let event = try hello()
        model.noteStreamEvent(event, from: machineID)
        model.apply(event, from: machineID)
    }

    @Test func aConnectionLostAfterANewerHelloLeavesTheMachineOnline() async throws {
        try await withHeldRefresh(.hangUp) { model, machineID, server, refresh in
            try streamSaysHello(model, machineID)
            server.release()
            await refresh.value
            let machine = try model.state.machine(id: machineID)
            #expect(machine.connection == .online && machine.sessions.count == 1)
            #expect(model.notices[.list] == nil && model.lastError == nil)
        }
    }

    @Test func aConnectionLostWithoutANewerEventShowsTheMachineOffline() async throws {
        try await withHeldRefresh(.hangUp) { model, machineID, server, refresh in
            server.release()
            await refresh.value
            let online = try model.state.machine(id: machineID).isOnline
            #expect(!online)
        }
    }

    @Test func aRevokedLoginStillSignsOutAfterANewerHello() async throws {
        let revoked = LateAnswerServer.json(#"{"error":{"code":"token_revoked","message":"revoked"}}"#, status: "401 Unauthorized")
        try await withHeldRefresh(revoked) { model, machineID, server, refresh in
            try streamSaysHello(model, machineID)
            server.release()
            await refresh.value
            #expect(model.phase == .loggedOut)
        }
    }
}

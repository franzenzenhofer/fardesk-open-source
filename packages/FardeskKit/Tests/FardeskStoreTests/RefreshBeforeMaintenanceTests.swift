import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Synchronization
import Testing

/// Which machines the local hub lists: none until a test adds one.
private final class Listing: Sendable {
    private let listed = Mutex(false)

    var isListed: Bool { listed.withLock { $0 } }

    func add() { listed.withLock { $0 = true } }
}

/// #464: a pull to refresh reads the computers as soon as the hub said which there are, not after the hub's other chores.
@MainActor
struct RefreshBeforeMaintenanceTests {
    nonisolated private static let name = "Studio"

    private static func hub(_ listing: Listing) throws -> LateAnswerServer {
        let machine = try Fixtures.data("Machine", "macosWithClaude")
        let sessions = Data("[".utf8) + (try Fixtures.data("SessionSummary", "idleAuto")) + Data("]".utf8)
        return try LateAnswerServer { request in
            if request.path == "/v1/hub" { return list(listing.isListed) }
            if request.path.hasSuffix("/v1/machine") { return LateAnswerServer.json(machine) }
            if request.path.contains("/v1/sessions") { return LateAnswerServer.json(sessions) }
            return LateAnswerServer.json(#"{"messages":[]}"#)
        }
    }

    nonisolated private static func list(_ withMachine: Bool) -> LocalHTTPResponse {
        let machine = #"{"name":"\#(name)","online":true,"hub":false,"lastSeen":null,"latencyMs":1,"problem":null,"detail":null,"sessions":1,"waiting":0,"working":0}"#
        return LateAnswerServer.json(#"{"hub":"Hub","checkedAt":"2026-11-25T09:30:00.000Z","machines":[\#(withMachine ? machine : "")]}"#)
    }

    /// Runs `body` with a stopped hub-mode model that has one message kept on the hub, so a poll has a chore to do. The
    /// hub's answer about it waits for `server.release()`.
    private func withKeptMessage(
        _ listing: Listing, hubPollTimeout: TimeInterval = 4, _ body: (AppModel, UUID, LateAnswerServer) async throws -> Void
    ) async throws {
        let server = try Self.hub(listing)
        defer { server.stop() }
        try await server.start()
        try await StoreSandbox.with { sandbox in
            let link = HubLink(url: server.url)
            try sandbox.keychainTokens.save("token", HubIdentity.tokenID(hub: link.url))
            let model = AppModel(configuration: sandbox.configuration(hub: link, hubPollTimeout: hubPollTimeout))
            await model.start()
            model.stop()
            defer { model.stop() }
            let elsewhere = SessionRef(machineID: UUID(), sessionID: "x")
            let kept = model.outbox.add(OutgoingMessage(text: "kept words"), to: elsewhere, kind: .reply, at: Date())
            model.outbox.set(kept, .keptOnHub("Hub"))
            server.hold({ $0.path == "/v1/hub/messages" }, answering: LateAnswerServer.json(#"{"messages":[]}"#))
            try await body(model, kept, server)
        }
    }

    @Test func aNewlyListedComputerIsReadWhileTheKeptMessagesAreStillBeingAskedFor() async throws {
        let listing = Listing()
        try await withKeptMessage(listing) { model, kept, server in
            listing.add()
            let began = ContinuousClock.now
            let refresh = Task { await model.refreshAll() }
            #expect(try await server.waitUntilHeld(), "the kept messages are asked for")
            let machineID = HubIdentity.machineID(name: Self.name)
            try await eventually("the rows of the new computer", timeout: .seconds(3), every: .milliseconds(5)) {
                (try? model.state.machine(id: machineID))?.sessions.isEmpty == false
            }
            print("SPEED first row of a newly listed computer, maintenance still held: \(began.duration(to: .now))")
            server.release()
            await refresh.value

            #expect(server.requests.filter { $0.path == "/v1/hub/messages" }.count == 1)
            #expect(model.outbox.message(kept)?.canRetry == true, "the hub's answer was applied")
        }
    }

    @Test func theSpinnerKeepsItsCapWhileTheKeptMessagesHang() async throws {
        try await withKeptMessage(Listing(), hubPollTimeout: 12) { model, _, server in
            let began = ContinuousClock.now
            await model.refresh()
            #expect(began.duration(to: .now) < AppModel.pullRefreshCap + .seconds(1))
            server.release()
        }
    }
}

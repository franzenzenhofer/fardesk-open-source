import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A real local HTTP server that answers the two overview routes with the committed fixtures after `delay` seconds:
/// a computer that is reachable but slow. Every request is recorded by the server.
private final class FixtureMachine: @unchecked Sendable {
    let server: LocalHTTPServer
    let sessionID: String

    init(delay: TimeInterval) throws {
        let machine = try Fixtures.data("Machine", "macosWithClaude")
        let session = try Fixtures.data("SessionSummary", "idleAuto")
        sessionID = try Fixtures.session("idleAuto").id
        server = try LocalHTTPServer { request in
            guard request.path.hasPrefix("/v1/machine") || request.path.hasPrefix("/v1/sessions") else {
                return LocalHTTPResponse(status: "404 Not Found", body: Data("{}".utf8))
            }
            // The server answers on one serial queue: only the session list is slow, so the machine call and the
            // stream do not queue behind it.
            guard request.path.hasPrefix("/v1/sessions") else { return LocalHTTPResponse(body: machine) }
            Thread.sleep(forTimeInterval: delay)
            return LocalHTTPResponse(body: Data("[".utf8) + session + Data("]".utf8))
        }
    }

    /// How often the overview route `/v1/sessions` was asked.
    var sessionReads: Int { server.requests.filter { $0.path.hasPrefix("/v1/sessions") }.count }

    func pair(_ name: String, in sandbox: StoreSandbox) async throws -> MachineEndpoint {
        try await server.start()
        let endpoint = MachineEndpoint(name: name, url: URL(string: "http://127.0.0.1:\(server.port)")!)
        var list = (try? sandbox.machinesFile.load()) ?? MachineList()
        list.add(endpoint)
        try sandbox.machinesFile.save(list)
        try sandbox.keychainTokens.save(TestDaemon.token, endpoint.id)
        return endpoint
    }
}

/// Row 4.4 and 4.8: pull to refresh never spins for long, and one changed row re-reads one machine.
@MainActor
struct FeltSpeedRefreshTests {
    @Test func pullToRefreshReturnsAfterTheCapAndTheSlowAnswerStillApplies() async throws {
        let slow = try FixtureMachine(delay: 6)
        defer { slow.server.stop() }
        try await StoreSandbox.with { sandbox in
            let endpoint = try await slow.pair("Slow", in: sandbox)
            let model = AppModel(configuration: sandbox.configuration(hubPollTimeout: 12))
            await model.start()
            let started = ContinuousClock.now
            await model.refresh()
            let took = started.duration(to: .now)
            print("FELT-SPEED pull to refresh with a machine that answers after 6 s: \(took)")
            #expect(took < AppModel.pullRefreshCap + .seconds(1), "the pull ends at the cap, not when the machine answers")
            let applied = try await waitUntil(timeout: .seconds(10)) {
                await MainActor.run { (try? model.state.machine(id: endpoint.id))?.sessions.map(\.id).contains(slow.sessionID) == true }
            }
            #expect(applied, "the slow answer is applied after the pull has returned")
            model.stop()
        }
    }

    @Test func refreshingOneMachineAsksOnlyThatMachine() async throws {
        let first = try FixtureMachine(delay: 0)
        let second = try FixtureMachine(delay: 0)
        defer { first.server.stop(); second.server.stop() }
        try await StoreSandbox.with { sandbox in
            let one = try await first.pair("One", in: sandbox)
            _ = try await second.pair("Two", in: sandbox)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            let before = (first.sessionReads, second.sessionReads)
            await model.refresh(machine: one.id)
            #expect(first.sessionReads == before.0 + 1, "the named machine was read once")
            #expect(second.sessionReads == before.1, "the other machine was not asked")
            model.stop()
        }
    }
}

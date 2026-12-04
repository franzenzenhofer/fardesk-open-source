import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// A real local server that takes every request and answers it far too late: a computer on a bad connection.
private final class SlowMachine: @unchecked Sendable {
    static let answerDelay: TimeInterval = 9
    private let server: LocalHTTPServer

    init() throws {
        server = try LocalHTTPServer { _ in
            Thread.sleep(forTimeInterval: SlowMachine.answerDelay)
            return LocalHTTPResponse(body: Data("{}".utf8))
        }
    }

    func start(for sandbox: StoreSandbox) async throws -> MachineEndpoint {
        try await server.start()
        let endpoint = MachineEndpoint(name: "slow", url: URL(string: "http://127.0.0.1:\(server.port)")!)
        var list = try sandbox.machinesFile.load()
        list.add(endpoint)
        try sandbox.machinesFile.save(list)
        try sandbox.keychainTokens.save(TestDaemon.token, endpoint.id)
        return endpoint
    }

    func stop() { server.stop() }
}

@MainActor
struct RefreshTests {
    private func listed(_ model: AppModel, _ id: UUID) throws -> [String] {
        try model.state.machine(id: id).listedSessions.map(\.id)
    }

    /// Rows c, b, a; "a" starts working (held below, it would sort first); then the user pins "b" (moves at once).
    private func heldModel(_ sandbox: StoreSandbox) async throws -> (AppModel, MachineEndpoint) {
        let (model, endpoint) = try await sandbox.startedModelWithSessions()
        let rows = [try SessionTouch.session("a", "idle", at: 0), try SessionTouch.session("b", "idle", at: 10), try SessionTouch.session("c", "idle", at: 20)]
        model.apply(.hello(machine: try Fixtures.machine(), sessions: rows), from: endpoint.id)
        #expect(try listed(model, endpoint.id) == ["c", "b", "a"])
        model.apply(.session(try SessionTouch.session("a", "working", at: 50)), from: endpoint.id)
        model.actOnRow(SessionRef(machineID: endpoint.id, sessionID: "b")) { $0.labelNow(.pin(true), id: "b") }
        return (model, endpoint)
    }

    @Test func aRefreshAfterARowActionKeepsTheOrderOfTheOtherRowsAndAPullReleasesIt() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await heldModel(sandbox)
            #expect(try listed(model, endpoint.id) == ["b", "c", "a"], "the pin moved at once, the other rows hold their place")
            await model.refresh(order: .keep)
            #expect(try listed(model, endpoint.id) == ["b", "c", "a"], "the rows do not jump after the user's own action")
            await model.refresh()
            #expect(try listed(model, endpoint.id) == ["b", "a", "c"], "pull to refresh applies the held moves")
        }
    }

    @Test func aSlowMachineDoesNotHoldBackPullToRefreshAndAnOfflineOneIsGivenOnlyAShortWait() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let slow = try SlowMachine()
                defer { slow.stop() }
                let slowEndpoint = try await slow.start(for: sandbox)
                let (model, live) = try await readyModel(daemon, sandbox)
                let started = ContinuousClock.now
                await model.refresh()
                let took = started.duration(to: .now)
                print("REFRESH-MEASURE pull to refresh with one machine that answers after \(SlowMachine.answerDelay) s: \(took)")
                #expect(took < .seconds(5), "the short poll timeout, not the 5 s request timeout")
                #expect(try model.state.machine(id: live.id).isOnline)
                model.markOffline(slowEndpoint.id)
                let second = ContinuousClock.now
                await model.refresh()
                let offlineTook = second.duration(to: .now)
                print("REFRESH-MEASURE pull to refresh with the slow machine offline: \(offlineTook)")
                #expect(offlineTook < .seconds(2.5), "an offline machine is given \(model.configuration.offlineProbeTimeout) s, not the poll timeout")
                model.stop()
            }
        }
    }
}

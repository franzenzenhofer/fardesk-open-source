import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Coming back from the background keeps what is in memory; only a real launch reads the disk cache again.
@MainActor
struct ReturnToForegroundTests {
    private func emptySnapshot(of machine: MachineState) -> MachineSnapshot {
        MachineSnapshot(machineID: machine.id, machine: machine.machine, sessions: [], lastSeen: machine.lastSeen)
    }

    private func bigSnapshot(of machine: MachineState, rows: Int) throws -> MachineSnapshot {
        let template = try #require(machine.sessions.first)
        let object = try #require(JSONSerialization.jsonObject(with: FardeskJSON.makeEncoder().encode(template)) as? [String: Any])
        let sessions = try (0..<rows).map { index -> SessionSummary in
            var copy = object
            copy["id"] = "bulk-\(index)"
            return try FardeskJSON.makeDecoder().decode(SessionSummary.self, from: JSONSerialization.data(withJSONObject: copy))
        }
        return MachineSnapshot(machineID: machine.id, machine: machine.machine, sessions: sessions, lastSeen: machine.lastSeen)
    }

    /// A logged-in model whose machine (never reachable here) has shown the fixture sessions, written to the disk cache.
    private func cachedModel(_ sandbox: StoreSandbox) async throws -> (AppModel, MachineEndpoint) {
        let endpoint = Fixtures.endpoint("Studio")
        var list = MachineList()
        list.add(endpoint)
        try sandbox.machinesFile.save(list)
        try sandbox.keychainTokens.save("test-token", endpoint.id)
        let model = AppModel(configuration: sandbox.configuration())
        await model.start()
        model.apply(try Fixtures.event("helloWithSessions"), from: endpoint.id)
        model.cacheWriter.flush()
        model.stop()
        return (model, endpoint)
    }

    @Test func theDecisionIsAResumeOnlyForAReadyModelThatWasPaused() {
        #expect(StartKind.decide(phase: .ready, pausedInBackground: true) == .resume)
        #expect(StartKind.decide(phase: .ready, pausedInBackground: false) == .cold)
        #expect(StartKind.decide(phase: .launching, pausedInBackground: true) == .cold)
        #expect(StartKind.decide(phase: .loggedOut, pausedInBackground: true) == .cold)
    }

    @Test func aReturnKeepsTheSessionsInMemoryAndReconnectsTheStreams() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                let shown = try model.state.machine(id: endpoint.id).sessions
                #expect(!shown.isEmpty)
                model.stop()
                #expect(model.streams.isEmpty)
                #expect(try model.state.machine(id: endpoint.id).sessions == shown, "the list stays while backgrounded")
                // A second disk decode would put this empty snapshot in place of the list.
                try sandbox.cache.save(emptySnapshot(of: model.state.machine(id: endpoint.id)))
                await model.start()
                #expect(model.phase == .ready)
                #expect(try model.state.machine(id: endpoint.id).sessions == shown, "no empty list, no second decode")
                #expect(model.streams.count == 1, "the stream is open again")
                let online = try await waitUntil { await MainActor.run { (try? model.state.machine(id: endpoint.id))?.isOnline == true } }
                #expect(online, "the machine came back online")
            }
        }
    }

    @Test func anOnlineMachineNeverFlickersToConnectingAcrossAResume() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                model.stop()
                await model.start()
                var seen: [ConnectionState] = []
                // Looking after every hop of the main actor, so no short state between two looks is missed.
                for _ in 0..<5000 {
                    seen.append(try model.state.machine(id: endpoint.id).connection)
                    await Task.yield()
                }
                #expect(seen.allSatisfy { $0 == .online }, "the list stays online while the streams open again: \(Set(seen.map { "\($0)" }))")
                #expect(model.streams.count == 1)
            }
        }
    }

    @Test func aColdStartRestoresTheSessionsFromTheDiskCache() async throws {
        try await StoreSandbox.with { sandbox in
            let (first, endpoint) = try await cachedModel(sandbox)
            let shown = try first.state.machine(id: endpoint.id).sessions
            #expect(!shown.isEmpty)
            let second = AppModel(configuration: sandbox.configuration())
            await second.start()
            #expect(try second.state.machine(id: endpoint.id).sessions == shown)
        }
    }

    @Test func returningIsMuchFasterThanAColdStartWithABigCache() async throws {
        try await StoreSandbox.with { sandbox in
            let (seed, endpoint) = try await cachedModel(sandbox)
            try sandbox.cache.save(bigSnapshot(of: seed.state.machine(id: endpoint.id), rows: 3000))
            let returning = AppModel(configuration: sandbox.configuration())
            await returning.start()
            var coldTimes: [Double] = [], returnTimes: [Double] = []
            for _ in 0..<5 {
                let fresh = AppModel(configuration: sandbox.configuration())
                let beforeCold = ContinuousClock.now
                await fresh.start()
                coldTimes.append(beforeCold.duration(to: .now).seconds)
                fresh.stop()
                returning.stop()
                let beforeReturn = ContinuousClock.now
                await returning.start()
                returnTimes.append(beforeReturn.duration(to: .now).seconds)
            }
            let coldMedian = coldTimes.sorted()[2], returnMedian = returnTimes.sorted()[2]
            print("RETURN-MEASURE cold start median \(coldMedian * 1000) ms, return after stop median \(returnMedian * 1000) ms (3000 cached rows)")
            #expect(returnMedian < coldMedian / 2)
        }
    }
}

private extension Duration {
    var seconds: Double { Double(components.seconds) + Double(components.attoseconds) / 1e18 }
}

import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #492: an update has succeeded only when the machine reports the version it was asked to install and no update runs
/// there any more.
@MainActor
struct UpdateArrivalTests {
    /// The progress of "Older" (4.2.0) after **Update all** with a 4.3.0 source, when its install ends as `outcome`.
    private func progress(after outcome: UpdateServer.Outcome) async throws -> MachineUpdateProgress? {
        var progress: MachineUpdateProgress?
        try await StoreSandbox.with { sandbox in
            let newest = try UpdateServer(version: "4.3.0", package: Data([1, 2, 3]))
            let older = try UpdateServer(version: "4.2.0", outcome: outcome)
            for server in [newest, older] { try await server.start() }
            defer { [newest, older].forEach { $0.stop() } }
            let machines = [UpdateRigMachine(name: "Newest", url: newest.url, version: "4.3.0"), UpdateRigMachine(name: "Older", url: older.url, version: "4.2.0")]
            let configuration = sandbox.configuration(updatePollInterval: 0.05, updateGiveUpAfter: 3)
            let rig = try await makeUpdateRig(sandbox, machines, configuration: configuration)
            await rig.model.updateAll()
            progress = rig.model.machineUpdates[try #require(rig.ids["Older"])]
        }
        return progress
    }

    private func failure(of progress: MachineUpdateProgress?) -> String {
        guard case .failed(let message)? = progress else {
            Issue.record("expected a failure, got \(String(describing: progress))")
            return ""
        }
        return message
    }

    @Test func theAskedVersionIsASuccess() async throws {
        #expect(try await progress(after: .becomesNewer("4.3.0")) == .updated(version: "4.3.0"))
    }

    @Test func anotherVersionThanTheAskedOneIsNoSuccess() async throws {
        #expect(try await failure(of: progress(after: .becomesNewer("4.2.5"))).hasPrefix("Not updated after"))
    }

    @Test func aRollbackToAnOlderVersionIsNoSuccess() async throws {
        #expect(try await failure(of: progress(after: .becomesNewer("4.1.0"))).hasPrefix("Not updated after"))
    }

    @Test func aNewerVersionThanAskedIsSaidAsSuch() async throws {
        let message = try await failure(of: progress(after: .becomesNewer("4.4.0")))
        #expect(message == "It runs 4.4.0, newer than the 4.3.0 that was asked for. Nothing else was installed.")
    }

    @Test func theAskedVersionWithTheUpdateStillRunningIsNotDone() async throws {
        #expect(try await failure(of: progress(after: .arrivesStillRunning("4.3.0"))).hasPrefix("Not updated after"))
    }

    // MARK: Hub

    /// A hub whose "Laptop" restarts on `arrives` after the hub said it installs `installs`.
    private func hubProgress(installs: String, arrives: String) async throws -> MachineUpdateProgress? {
        let listed = ["Studio", "Laptop"].map { name in
            #"{"name":"\#(name)","online":true,"hub":\#(name == "Studio"),"lastSeen":null,"latencyMs":1,"problem":null,"detail":null,"sessions":0,"waiting":0,"working":0}"#
        }.joined(separator: ",")
        let list = #"{"hub":"Studio","checkedAt":"2026-11-25T09:30:00.000Z","machines":[\#(listed)]}"#
        let result = #"{"source":"Studio","version":"\#(installs)","machines":[{"name":"Laptop","from":"4.2.0","result":"started","message":null}]}"#
        let overrides: [String: any Sendable] = ["version": arrives, "update": ["state": "idle"]]
        let machine = try FardeskJSON.makeEncoder().encode(Fixtures.machine(overriding: overrides))
        let hub = try LateAnswerServer { request in
            if request.path == "/v1/hub" { return LateAnswerServer.json(list) }
            if request.path == "/v1/hub/update-all" { return LateAnswerServer.json(result) }
            if request.path.hasSuffix("/v1/machine") { return LateAnswerServer.json(machine) }
            return LateAnswerServer.json(#"{"error":{"code":"not_found","message":"no such route"}}"#, status: "404 Not Found")
        }
        defer { hub.stop() }
        try await hub.start()
        var progress: MachineUpdateProgress?
        try await StoreSandbox.with { sandbox in
            let link = HubLink(url: hub.url)
            try sandbox.keychainTokens.save("token", HubIdentity.tokenID(hub: link.url))
            let configuration = sandbox.configuration(hub: link, updatePollInterval: 0.05, updateGiveUpAfter: 3)
            let model = AppModel(configuration: configuration)
            await model.start()
            model.stop()
            await model.pollHub()
            model.stop()
            let (studio, laptop) = (HubIdentity.machineID(name: "Studio"), HubIdentity.machineID(name: "Laptop"))
            model.apply(try updateHello("4.3.0"), from: studio)
            model.apply(try updateHello("4.2.0"), from: laptop)
            await model.updateAll()
            progress = model.machineUpdates[laptop]
        }
        return progress
    }

    @Test func theHubsDecisionSaysWhichVersionMustArrive() async throws {
        #expect(try await hubProgress(installs: "4.2.5", arrives: "4.2.5") == .updated(version: "4.2.5"))
        #expect(try await failure(of: hubProgress(installs: "4.3.0", arrives: "4.2.5")).hasPrefix("Not updated after"))
    }
}

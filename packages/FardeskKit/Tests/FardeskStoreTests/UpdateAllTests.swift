import CryptoKit
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

struct SemanticVersionTests {
    @Test func comparesNumberByNumber() throws {
        let older = try #require(SemanticVersion("4.9.0"))
        let newer = try #require(SemanticVersion("4.10.0"))
        #expect(older < newer)
        #expect(try #require(SemanticVersion("5.0.0")) > #require(SemanticVersion("4.99.99")))
        #expect(try #require(SemanticVersion("4.2.1+build.7")) == #require(SemanticVersion("4.2.1")))
    }

    /// The same order as the daemon's `compareVersions` (core/semver.test.ts): the app picks the machines **Update all**
    /// brings up to date, the daemon decides what it installs, so for a pre-release they must agree (XCT-5).
    @Test func putsAPreReleaseBeforeItsReleaseLikeTheDaemon() throws {
        let order = ["4.3.0-1", "4.3.0-beta", "4.3.0-beta.1", "4.3.0-beta.2", "4.3.0-beta.10", "4.3.0-rc", "4.3.0", "4.3.1-rc.1"]
        let versions = try order.map { try #require(SemanticVersion($0)) }
        for (older, newer) in zip(versions, versions.dropFirst()) {
            #expect(older < newer)
            #expect(older != newer)
        }
        #expect(try #require(SemanticVersion("4.3.0-rc")) == #require(SemanticVersion("4.3.0-rc")))
        #expect(Set(versions).count == order.count)
    }

    @Test func refusesTextThatIsNotAVersion() {
        #expect(SemanticVersion("") == nil)
        #expect(SemanticVersion("unknown") == nil)
        #expect(SemanticVersion("4.x.0") == nil)
        #expect(SemanticVersion("4..0") == nil)
    }
}

/// **Update all** against real local HTTP servers that play the lifeline routes of several machines.
@MainActor
struct UpdateAllTests {
    /// A model with one machine per server (name -> server, reported version), already stopped so only the test acts.
    private func rig(
        _ sandbox: StoreSandbox, _ machines: [(String, UpdateServer, String)], configuration: AppModelConfiguration? = nil
    ) async throws -> (model: AppModel, ids: [String: UUID]) {
        let rigged = machines.map { name, server, version in UpdateRigMachine(name: name, url: server.url, version: version) }
        return try await makeUpdateRig(sandbox, rigged, configuration: configuration)
    }

    private func started(_ servers: [UpdateServer]) async throws {
        for server in servers { try await server.start() }
    }

    @Test func thePlanNamesTheSourceAndTheOlderMachines() async throws {
        try await StoreSandbox.with { sandbox in
            let (newest, older, same) = (try UpdateServer(version: "4.3.0"), try UpdateServer(version: "4.2.0"), try UpdateServer(version: "4.3.0"))
            try await started([newest, older, same])
            defer { [newest, older, same].forEach { $0.stop() } }
            let rig = try await rig(sandbox, [("Newest", newest, "4.3.0"), ("Older", older, "4.2.0"), ("Same", same, "4.3.0")])
            let plan = rig.model.updatePlan
            #expect(plan.source?.versionText == "4.3.0")
            #expect(plan.targets.map(\.name) == ["Older"])
            #expect(plan.headline == "1 machine can be updated to 4.3.0")
            #expect(plan.machineLines == ["Older: 4.2.0 to 4.3.0"])
            // The hub takes the package from any computer with that version: a name would be a guess. And a restart is
            // felt in the chats Fardesk started, so the words say it before the tap.
            #expect(plan.explanation == "It copies the newer Fardesk from another of your computers, then its Fardesk service restarts once. Chats started in Fardesk stop what they are doing and come back; chats in a terminal go on.")
            let prompt = try #require(plan.coordinatorPrompt)
            #expect(prompt.contains("Older (4.2.0)") && prompt.contains("Do not update anything until I say so"))
            #expect(plan.needsUpdate(try #require(rig.ids["Older"])))
            #expect(!plan.needsUpdate(try #require(rig.ids["Same"])))
            #expect(plan.summary == "1 machine can be updated")
        }
    }

    @Test func nothingToUpdateWhenAllMachinesRunTheSameRelease() async throws {
        try await StoreSandbox.with { sandbox in
            let (first, second) = (try UpdateServer(version: "4.3.0"), try UpdateServer(version: "4.3.0"))
            try await started([first, second])
            defer { [first, second].forEach { $0.stop() } }
            let rig = try await rig(sandbox, [("One", first, "4.3.0"), ("Two", second, "4.3.0")])
            #expect(rig.model.updatePlan.isEmpty)
            #expect(rig.model.updatePlan.summary == nil)
            await rig.model.updateAll()
            #expect(rig.model.machineUpdates.isEmpty)
            #expect(first.posted.isEmpty && second.posted.isEmpty)
        }
    }

    @Test func aMachineOfAnotherMajorIsMarkedAndStillUpdatable() async throws {
        try await StoreSandbox.with { sandbox in
            let (newest, odd) = (try UpdateServer(version: "4.3.0"), try UpdateServer(version: "5.0.0"))
            try await started([newest, odd])
            defer { [newest, odd].forEach { $0.stop() } }
            let rig = try await rig(sandbox, [("Newest", newest, "4.3.0"), ("Odd", odd, "4.3.0")])
            rig.model.apply(try updateHello("4.0.0", contract: 5), from: try #require(rig.ids["Odd"]))
            #expect(rig.model.runsDifferentVersion(try #require(rig.ids["Odd"])))
            #expect(!rig.model.runsDifferentVersion(try #require(rig.ids["Newest"])))
            #expect(rig.model.updatePlan.needsUpdate(try #require(rig.ids["Odd"])))
        }
    }

    @Test func theAppRelaysThePackageFromTheNewestMachineAndFollowsEachOne() async throws {
        let package = Data((0..<4_000).map { UInt8($0 % 251) })
        let expected = SHA256.hash(data: package).map { String(format: "%02x", $0) }.joined()
        try await StoreSandbox.with { sandbox in
            let newest = try UpdateServer(version: "4.3.0", package: package)
            let good = try UpdateServer(version: "4.2.0", outcome: .becomesNewer("4.3.0"))
            let bad = try UpdateServer(version: "4.1.0", outcome: .fails("not enough disk space"))
            let refusing = try UpdateServer(version: "4.1.0", outcome: .refuses)
            try await started([newest, good, bad, refusing])
            defer { [newest, good, bad, refusing].forEach { $0.stop() } }
            let rig = try await rig(sandbox, [("Newest", newest, "4.3.0"), ("Good", good, "4.2.0"), ("Bad", bad, "4.1.0"), ("Refusing", refusing, "4.1.0")])
            await rig.model.updateAll()

            #expect(newest.requestedPaths.contains("GET /v1/update/package"))
            // A holder older than signed-update answers the signature route with "no route": the package goes without one.
            #expect(newest.requestedPaths.contains("GET /v1/update/signature"))
            #expect(newest.posted.isEmpty)
            let sent = try #require(good.posted.first)
            #expect(sent.body == package)
            #expect(sent.sha256 == expected)
            #expect(sent.contentType == "application/gzip")
            #expect(sent.signature == nil)
            let updates = rig.model.machineUpdates
            #expect(updates[try #require(rig.ids["Good"])] == .updated(version: "4.3.0"))
            #expect(updates[try #require(rig.ids["Bad"])] == .failed(message: "not enough disk space"))
            guard case .failed(let message)? = updates[try #require(rig.ids["Refusing"])] else {
                Issue.record("the refused install must show as failed")
                return
            }
            #expect(message.contains("update refused"))
            #expect(updates[try #require(rig.ids["Newest"])] == nil)
        }
    }

    /// A sandbox with the newest machine plus one that answers an update but stays on 4.2.0, both running while `body` acts.
    private func withStuckMachine(
        giveUpAfter: TimeInterval,
        _ body: ((model: AppModel, ids: [String: UUID]), UpdateServer) async throws -> Void
    ) async throws {
        try await StoreSandbox.with { sandbox in
            let newest = try UpdateServer(version: "4.3.0", package: Data([1, 2, 3]))
            let stuck = try UpdateServer(version: "4.2.0", outcome: .becomesNewer("4.2.0"))
            try await started([newest, stuck])
            defer { [newest, stuck].forEach { $0.stop() } }
            let rig = try await rig(
                sandbox, [("Newest", newest, "4.3.0"), ("Stuck", stuck, "4.2.0")],
                configuration: sandbox.configuration(updatePollInterval: 0.05, updateGiveUpAfter: giveUpAfter)
            )
            try await body(rig, stuck)
        }
    }

    @Test func aMachineThatNeverChangesIsGivenUpWithAPlainMessage() async throws {
        try await withStuckMachine(giveUpAfter: 0.3) { rig, _ in
            await rig.model.updateAll()
            guard case .failed(let message)? = rig.model.machineUpdates[try #require(rig.ids["Stuck"])] else {
                Issue.record("a machine that stays on its version must show as failed")
                return
            }
            #expect(message.hasPrefix("Not updated after"))
        }
    }

    /// #339: a wipe stops Update all; a result that comes later belongs to the old login and must not show in the next one.
    @Test func aWipeDuringUpdateAllLeavesNoUpdateResult() async throws {
        try await withStuckMachine(giveUpAfter: 1) { rig, stuck in
            let model = rig.model
            let run = Task { await model.updateAll() }
            let sent = try await waitUntil { !stuck.posted.isEmpty }
            #expect(sent, "the update was sent and is being followed")

            model.wipeEverything(reason: nil)
            await run.value

            #expect(model.machineUpdates.isEmpty, "left after the wipe: \(model.machineUpdates)")
            #expect(!model.showsUpdateLine)
        }
    }
}

import FardeskClient
import FardeskFixtures
import FardeskModels
import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Ticket #106, CLI side: a failed `fardesk pair` leaves a record (step and error code, never the link) that the next
/// command reaching the hub delivers.
struct PairingProblemCLITests {
    private static let badHost = "desk.example.com"

    private func badLink() -> String {
        let json = #"{"v":3,"name":"n","url":"http://\#(Self.badHost):4780","code":"\#(String(repeating: "c", count: 32))","hub":false}"#
        return PairingLinkText.make(json)
    }

    private func queued(_ cli: CLIHarness) throws -> [TelemetryReport] {
        let file = cli.machinesURL.deletingLastPathComponent().appending(path: "cli-telemetry-queue.json")
        guard let data = try? Data(contentsOf: file) else { return [] }
        return try FardeskJSON.makeDecoder().decode([TelemetryReport].self, from: data)
    }

    @Test func aFailedPairIsQueuedWithStepAndCodeButNeverTheLink() async throws {
        let cli = try CLIHarness()
        let link = badLink()
        let failed = await cli.run(["pair", link])
        #expect(failed.status == 1)
        let reports = try queued(cli).filter { $0.area == PairingProblem.area }
        let report = try #require(reports.first)
        #expect(reports.count == 1)
        #expect(report.message.hasPrefix("Pairing failed at step: \(PairingStep.readLink.rawValue)"), "\(report.message)")
        #expect(report.platform == "cli test-host")
        let stored = try String(contentsOf: cli.machinesURL.deletingLastPathComponent().appending(path: "cli-telemetry-queue.json"), encoding: .utf8)
        #expect(!stored.contains(Self.badHost) && !stored.contains(link) && !stored.contains("fardesk://"), "no link or address in the queue file")
    }

    @Test func tailscaleOffIsRecordedAsThatStepWithoutAnErrorCode() async throws {
        let cli = try CLIHarness()
        let failed = await cli.run(["pair", badLink()], tailscaleIsOn: { false })
        #expect(failed.status == 1)
        let report = try #require(try queued(cli).first { $0.area == PairingProblem.area })
        #expect(report.message == "Pairing failed at step: \(PairingStep.tailscale.rawValue)")
        #expect(report.code == nil)
    }

    @Test(.enabled(if: DaemonCapabilities.hasAuth, DaemonCapabilities.authSkipReason))
    func theNextCommandThatReachesTheHubDeliversTheRecordAndEmptiesTheQueue() async throws {
        try await HubRig.with { rig in
            let cli = try CLIHarness()
            #expect(await cli.run(["pair", badLink()]).status == 1, "fails before any machine is paired")
            #expect(try queued(cli).contains { $0.area == PairingProblem.area }, "waits in the queue")
            #expect(await cli.run(["hub", "--set", rig.hub.url.absoluteString]).status == 0)
            let login = await cli.run(["pair", try await PairingLinks.make(for: rig.hub, name: HubRig.hubName, hub: true)])
            #expect(login.status == 0, "\(login.errText)")
            #expect(await cli.run(["machines"]).status == 0)
            let listed = try await cli.wait(["errors", "--json"]) { $0.outText.contains("Pairing failed at step") }
            let delivered = try FardeskJSON.makeDecoder().decode([TelemetryReport].self, from: Data(listed.outText.utf8))
            let report = try #require(delivered.first { $0.area == PairingProblem.area })
            #expect(report.platform == "cli test-host")
            #expect(!listed.outText.contains(Self.badHost))
            #expect(try queued(cli).allSatisfy { $0.area != PairingProblem.area }, "delivered reports leave the queue")
        }
    }
}

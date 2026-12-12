import FardeskCLICore
import FardeskFixtures
import FardeskModels
import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #346: a command that asks several machines ends with status 1 when one of them failed, after printing what the
/// others answered; when none answered it prints no empty result that reads like the truth.
struct FanOutExitTests {
    @Test(arguments: [["devices"], ["folders"], ["errors"], ["events"]])
    func aCommandWhoseOnlyMachineDoesNotAnswerEndsWithStatusOne(arguments: [String]) async throws {
        let cli = try CLIHarness()
        try cli.addDeadMachine()
        let result = await cli.run(arguments)
        #expect(result.status == 1, "\(result.outText) \(result.errText)")
        #expect(result.errText.contains("dead"))
        #expect(!result.outText.contains("No errors reported"), "nothing was asked successfully, so nothing is claimed")
    }

    @Test func theAnswersOfTheOtherMachinesArePrintedBeforeTheFailureStatus() async throws {
        try await CLIHarness.withPairedDaemon { cli, _ in
            #expect(await cli.run(["errors", "--report", "one machine answers"]).status == 0)
            try cli.addDeadMachine()
            let result = await cli.run(["errors"])
            #expect(result.outText.contains("one machine answers"))
            #expect(result.status == 1)
        }
    }
}

/// #349: a report the machine refuses (invalid_request) leaves the CLI's queue like it leaves the app's; it never blocks
/// the reports after it.
struct CLITelemetryFlushTests {
    @Test func aBatchTheHubRefusesLeavesTheQueue() async throws {
        let refusal = LocalHTTPResponse(status: "400 Bad Request", body: Data(#"{"error":{"code":"invalid_request","message":"refused"}}"#.utf8))
        let server = try LocalHTTPServer { _ in refusal }
        try await server.start()
        defer { server.stop() }
        let cli = try CLIHarness()
        let hub = try #require(URL(string: "http://127.0.0.1:\(server.port)"))
        #expect(await cli.run(["hub", "--set", hub.absoluteString]).status == 0)
        try TokenStore.file(url: cli.tokensURL).save("t", HubIdentity.tokenID(hub: hub))
        await cli.run(["machines"])
        #expect(server.requests.contains { $0.method == "POST" && $0.path == "/v1/telemetry" }, "the batch was sent")
        let queueFile = cli.machinesURL.deletingLastPathComponent().appending(path: "cli-telemetry-queue.json")
        let queued = try FardeskJSON.makeDecoder().decode([TelemetryReport].self, from: Data(contentsOf: queueFile))
        #expect(queued.isEmpty, "still queued: \(queued.map(\.message))")
    }
}

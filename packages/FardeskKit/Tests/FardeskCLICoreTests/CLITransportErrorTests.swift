import Testing

/// SKM-18: a machine that cannot be reached is said as such, in words and in `--json`, never as an `internal` error.
struct CLITransportErrorTests {
    @Test func aRefusedConnectionIsAnOfflineMachineInWords() async throws {
        let cli = try CLIHarness()
        try cli.addDeadMachine()
        let result = await cli.run(["devices"])
        #expect(result.status == 1)
        #expect(result.errText.contains("error: dead: ") && result.errText.contains("(machine_offline)"), "\(result.errText)")
        #expect(!result.errText.contains("(internal)"), "\(result.errText)")
    }

    @Test func aRefusedConnectionIsAnOfflineMachineInJSON() async throws {
        let cli = try CLIHarness()
        try cli.addDeadMachine()
        let result = await cli.run(["devices", "--json"])
        #expect(result.status == 1)
        #expect(result.errText.contains(#""code":"machine_offline""#), "\(result.errText)")
        #expect(result.errText.contains(#""message":"dead: "#), "\(result.errText)")
    }
}

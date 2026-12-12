import FardeskClient
import FardeskCLICore
import FardeskFixtures
import FardeskModels
import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

struct AuthCommandTests {
    @Test(arguments: ["login", "rotate-password"])
    func thePasswordCommandsAreGone(command: String) async throws {
        let cli = try CLIHarness()
        let result = await cli.run([command])
        #expect(result.status == 64, "\(result.errText)")
    }

    @Test func devicesRevokeAndLogoutWorkEndToEnd() async throws {
        try await CLIHarness.withPairedDaemon { cli, daemon in
            let code = try await PairingLinks.mintCode(url: daemon.url)
            _ = try await daemon.api(token: nil, timeout: 5).pair(code: code, deviceName: "Test Phone")

            let devices = await cli.run(["devices"])
            #expect(devices.status == 0 && devices.outText.contains("Test Phone") && devices.outText.contains("(this device)"))
            let json = await cli.run(["devices", "--json", "--machine", "box"])
            let rows = try #require(JSONSerialization.jsonObject(with: Data(json.outText.utf8)) as? [[String: Any]])
            #expect(rows.count == 2)

            let revoked = await cli.run(["revoke", "Test Phone"])
            #expect(revoked.status == 0 && revoked.outText == "box: revoked 1 device")
            let afterwards = await cli.run(["devices"])
            #expect(afterwards.outText.contains("revoked"))

            let out = await cli.run(["logout"])
            #expect(out.status == 0 && out.outText == "box: logged out")
            let tokens = TokenStore.file(url: cli.tokensURL)
            let any = try tokens.hasAnyToken()
            #expect(!any)
        }
    }

    @Test func revokeAllAcrossMachinesEndsThisCliToken() async throws {
        try await CLIHarness.withPairedDaemon { cli, _ in
            let result = await cli.run(["revoke", "--all", "--all-machines", "--json"])
            #expect(result.status == 0 && result.outText.contains("\"revoked\":1"))
            let next = await cli.run(["devices"])
            #expect(next.status == 1, "every machine failed: a script must see it (#346)")
            #expect(next.errText.contains("(token_revoked)"))
            let tokens = TokenStore.file(url: cli.tokensURL)
            let any = try tokens.hasAnyToken()
            #expect(!any)
        }
    }

    /// #346: a watch whose every machine failed for good ends with status 1, not as a clean end.
    @Test func aWatchWhoseEveryMachineRefusesEndsWithStatusOne() async throws {
        try await CLIHarness.withPairedDaemon { cli, _ in
            #expect(await cli.run(["revoke", "--all", "--all-machines"]).status == 0)
            let watch = await cli.run(["sessions", "--watch"])
            #expect(watch.status == 1, "\(watch.errText)")
            #expect(watch.errText.contains("box"))
        }
    }
}

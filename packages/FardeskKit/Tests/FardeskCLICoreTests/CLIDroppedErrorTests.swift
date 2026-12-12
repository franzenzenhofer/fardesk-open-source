@testable import FardeskCLICore
import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// #394: the command line says what went wrong instead of dropping it, and keeps the error the user needs.
struct CLIDroppedErrorTests {
    private func setMode(_ mode: Int, of url: URL) throws {
        try FileManager.default.setAttributes([.posixPermissions: mode], ofItemAtPath: url.path)
    }

    @Test func anAttachmentThatCannotBeReadSaysWhy() throws {
        let folder = try makeTemporaryDirectory()
        let notAFile = folder.appending(path: "picture.png", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: notAFile, withIntermediateDirectories: true)
        for path in [notAFile.path, folder.appending(path: "gone.png").path] {
            do {
                _ = try AttachmentFile.preflight(path)
                Issue.record("\(path) must not be read")
            } catch CLIError.failed(let message) {
                #expect(message.hasPrefix("Cannot read \(path): ") && message.count > "Cannot read \(path): ".count, "\(message)")
            }
        }
    }

    @Test func aRevokedTokenStaysTheErrorWhenItsTokensCannotBeDeleted() async throws {
        try await CLIHarness.withPairedDaemon { cli, _ in
            #expect(await cli.run(["revoke", "--all", "--all-machines"]).status == 0)
            let folder = cli.tokensURL.deletingLastPathComponent()
            try setMode(0o500, of: folder)
            defer { try? setMode(0o700, of: folder) }
            let next = await cli.run(["devices"])
            #expect(next.status == 1 && next.errText.contains("(token_revoked)"), "\(next.errText)")
            #expect(next.errText.contains("could not delete this device's tokens"), "\(next.errText)")
        }
    }

    @Test func aMachineListThatCannotBeSavedIsAWarning() async throws {
        try await CLIHarness.withHubCLI { cli, _ in
            let folder = cli.machinesURL.deletingLastPathComponent()
            try setMode(0o500, of: folder)
            defer { try? setMode(0o700, of: folder) }
            let machines = await cli.run(["machines"])
            #expect(machines.status == 0, "\(machines.errText)")
            #expect(machines.errText.contains("could not save the machine list"), "\(machines.errText)")
        }
    }
}

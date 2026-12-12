@testable import FardeskCLICore
import FardeskFixtures
import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

private let endedShort = shortID(SeedSession.endedSessionID)

/// `fardesk reply --attach` (#417, #419): every file is checked against the shared size policy before the chat is
/// resolved and before the first upload, and each file is read one at a time, bounded, right before its upload.
struct ReplyAttachmentTests {
    /// The uploads the daemon stored, in the order they came (the index keeps insertion order).
    private static func uploads(_ daemon: TestDaemon) -> [String] {
        let index = daemon.stateDirectory.appending(path: "attachments-index.json")
        guard let text = try? String(contentsOf: index, encoding: .utf8) else { return [] }
        let pattern = /"path"\s*:\s*"([^"]+)"/
        return text.matches(of: pattern).map { String($0.output.1.split(separator: "/").last ?? "") }
    }

    private static func write(_ bytes: Int, named name: String, in cli: CLIHarness) throws -> URL {
        let url = cli.home.appending(path: name)
        try Data(repeating: 7, count: bytes).write(to: url)
        return url
    }

    /// A file of `bytes` that takes no disk space: its size is set, nothing is written.
    private static func sparse(_ bytes: UInt64, named name: String, in cli: CLIHarness) throws -> URL {
        let url = cli.home.appending(path: name)
        try Data().write(to: url)
        let handle = try FileHandle(forWritingTo: url)
        try handle.truncate(atOffset: bytes)
        try handle.close()
        return url
    }

    @Test func anEmptyFileStopsTheReplyBeforeAnyUpload() async throws {
        try await CLIHarness.withPairedDaemon { cli, daemon in
            let valid = try Self.write(3, named: "shot.png", in: cli)
            let empty = try Self.write(0, named: "note.wav", in: cli)
            let result = await cli.run(["reply", endedShort, "see", "--attach", valid.path, "--attach", empty.path])
            #expect(result.status == 1 && result.errText.contains("note.wav is empty."), "\(result.errText)")
            #expect(Self.uploads(daemon).isEmpty, "nothing was uploaded")
        }
    }

    @Test func aSparseOversizeLastFileIsRefusedLocallyAndNoEarlierFileIsUploaded() async throws {
        try await CLIHarness.withPairedDaemon { cli, daemon in
            let first = try Self.write(3, named: "first.png", in: cli)
            let big = try Self.sparse(30_000_000, named: "big.png", in: cli)
            let result = await cli.run(["reply", endedShort, "see", "--attach", first.path, "--attach", big.path])
            // 30.0 MB comes from the size on disk: the bounded read never sees more than the limit plus one byte.
            #expect(result.status == 1 && result.errText.contains("big.png is 30.0 MB; the limit is 20 MB."), "\(result.errText)")
            #expect(Self.uploads(daemon).isEmpty)
        }
    }

    @Test func severalValidFilesAreUploadedInTheirOrder() async throws {
        try await CLIHarness.withPairedDaemon { cli, daemon in
            let names = ["a.png", "b.wav", "c.png"]
            let paths = try names.map { try Self.write(4, named: $0, in: cli).path }
            let result = await cli.run(["reply", endedShort, "see"] + paths.flatMap { ["--attach", $0] })
            #expect(result.status == 1, "the ended chat refuses the message after the uploads: \(result.errText)")
            let stored = Self.uploads(daemon)
            #expect(stored.count == 3 && zip(stored, names).allSatisfy { $0.hasSuffix($1) }, "\(stored)")
        }
    }

    @Test func aFileUnreadableAtItsUploadStopsTheMessageAndSaysWhich() async throws {
        try await CLIHarness.withPairedDaemon { cli, daemon in
            let first = try Self.write(3, named: "first.png", in: cli)
            let locked = try Self.write(3, named: "locked.png", in: cli)
            try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: locked.path)
            let result = await cli.run(["reply", endedShort, "see", "--attach", first.path, "--attach", locked.path])
            #expect(result.status == 1 && result.errText.contains("Cannot read \(locked.path)"), "\(result.errText)")
            #expect(Self.uploads(daemon).count == 1, "the first file is only staged; the message never went")
        }
    }

    /// A file that grew after the check, and one whose size the system cannot tell (a device), are cut off at the limit
    /// plus one byte and refused by name.
    @Test func theReadIsBoundedForAFileThatGrewAndForOneWithoutASize() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "fardesk-attach-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { removeTemporaryDirectory(folder) }
        let url = folder.appending(path: "grows.png")
        try Data(repeating: 1, count: 5).write(to: url)
        let file = try AttachmentFile.preflight(url.path)
        let handle = try FileHandle(forWritingTo: url)
        try handle.truncate(atOffset: 30_000_000)
        try handle.close()
        #expect(throws: CLIError.failed("--attach \(url.path): grows.png is over the limit of 20 MB.")) { try file.payload() }

        let device = AttachmentFile(url: URL(filePath: "/dev/zero"), path: "/dev/zero", name: "zero.png", mediaType: "image/png")
        #expect(throws: CLIError.failed("--attach /dev/zero: zero.png is over the limit of 20 MB.")) { try device.payload() }

        try Data().write(to: url)
        #expect(throws: CLIError.failed("--attach \(url.path): grows.png is empty.")) { try file.payload() }
    }
}

import FardeskStore
import Foundation
import Testing

/// One size policy for every attachment the app and the CLI send (#417): empty and too large are refused before the
/// daemon refuses the whole message, each with its own words, and the limit is the daemon's own number.
struct AttachmentSizeTests {
    @Test func zeroIsEmptyOneAndTheLimitFitAndOneMoreIsTooLarge() {
        #expect(ComposerFileRules.check(byteCount: 0) == .empty)
        #expect(ComposerFileRules.check(byteCount: 1) == .ok)
        #expect(ComposerFileRules.check(byteCount: 20_000_000) == .ok)
        #expect(ComposerFileRules.check(byteCount: 20_000_001) == .tooLarge)
        #expect(ComposerFileRules.check(byteCount: -1) == .empty, "a size the system could not tell is no content")
        #expect(!ComposerFileRules.fits(byteCount: 0), "fits says the same as check")
    }

    @Test func eachRefusalNamesTheFileAndItsReason() {
        #expect(ComposerFileRules.rejection(name: "report.pdf", byteCount: 0) == "report.pdf is empty.")
        #expect(ComposerFileRules.rejection(name: "report.pdf", byteCount: 25_300_000) == "report.pdf is 25.3 MB; the limit is 20 MB.")
        #expect(ComposerFileRules.rejection(name: "report.pdf", byteCount: 1) == nil)
        #expect(ComposerFileRules.rejection(name: "report.pdf", byteCount: 20_000_000) == nil)
    }

    /// The Swift limit is read against the daemon's source, so the two cannot drift apart.
    @Test func theLimitIsTheDaemonsMaxAttachmentBytes() throws {
        let store = URL(filePath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appending(path: "../../daemon/fardeskd/src/attachments/store.ts").standardizedFileURL
        let source = try String(contentsOf: store, encoding: .utf8)
        let line = try #require(source.split(separator: "\n").first { $0.contains("export const MAX_ATTACHMENT_BYTES") })
        let digits = line.split(separator: "=").last.map { $0.filter(\.isNumber) } ?? ""
        #expect(Int(digits) == ComposerFileRules.maxBytes, "\(line)")
    }
}

import FardeskModels
import Foundation
import Testing
@testable import FardeskStore

/// The drafts hold 64 MB together. A draft alone over that keeps its text and loses its newest pictures and files; the
/// store says which ones (#532), so the composer can warn in place instead of a file vanishing without a word.
@MainActor
struct DraftOmittedFilesTests {
    private let chat = DraftKey.chat(machineID: UUID(), sessionID: "d1")
    private static let megabyte = 1_000_000
    private static let bigBytes = 17 * megabyte

    /// One 17 MB file: four of them are more than the drafts hold together.
    static func bigFile(_ number: Int) -> DraftAttachment {
        DraftAttachment(
            id: UUID(), kind: .file, name: "scan-\(number).pdf", mediaType: "application/pdf",
            data: Data(repeating: UInt8(number), count: bigBytes))
    }

    /// The acceptance: four 17 MB files in an otherwise empty draft, the newest left out and named; make it fit and the
    /// warning goes.
    @Test func fourBigFilesLoseTheNewestOneAndItIsNamed() async throws {
        let store = await DraftStoreTests.store(nil)
        let files = (1...4).map(Self.bigFile)
        let dropped = store.keep(ComposerDraft(attachments: files), for: chat)
        #expect(dropped == [files[3].record], "the newest file does not fit next to the other three")
        #expect(store.omitted[chat] == [files[3].record])
        #expect(store.fileIDs(chat) == files.prefix(3).map(\.id))
        let warning = try #require(store.omittedWarning(chat))
        #expect(warning.contains("scan-4.pdf"))
        #expect(!warning.contains("scan-3.pdf"), "the kept files are not named")
        #expect(warning.contains("64 MB"), "it names the budget it passed")

        store.keep(ComposerDraft(attachments: Array(files.prefix(3))), for: chat)
        #expect(store.omitted[chat] == nil && store.omittedWarning(chat) == nil, "it fits: the warning clears")
    }

    /// What the warning promises is what comes back after a restart: exactly the kept files, and nothing called unreadable.
    @Test func aReopenedDraftHoldsExactlyWhatTheWarningLeftOut() async throws {
        let folder = DraftStoreTests.folder()
        let files = (1...4).map(Self.bigFile)
        let first = await DraftStoreTests.store(folder)
        first.keep(ComposerDraft(text: "the scans", attachments: files), for: chat)
        #expect(first.omitted[chat]?.map(\.name) == ["scan-4.pdf"])
        DraftStoreTests.settle(first)

        let second = await DraftStoreTests.store(folder)
        let restored = try #require(await second.restore(chat))
        #expect(restored.draft.attachments.map(\.name) == ["scan-1.pdf", "scan-2.pdf", "scan-3.pdf"])
        #expect(restored.unreadable.isEmpty, "left out by the budget is not the same as unreadable")
        #expect(second.omitted.isEmpty, "a fresh run left nothing out")
    }

    /// A change that keeps the same content neither takes the warning away while the field still holds the file nor
    /// brings it back once the file has left the composer.
    @Test func theWarningStaysWhileTheFieldHoldsTheFileAndGoesWithIt() async {
        let store = await DraftStoreTests.store(nil)
        let files = (1...4).map(Self.bigFile)
        let draft = ComposerDraft(text: "the scans", attachments: files)
        store.keep(draft, for: chat)
        store.keep(draft, for: chat)
        #expect(store.omitted[chat]?.map(\.name) == ["scan-4.pdf"], "the fourth file is still in the field")
        store.keep(ComposerDraft(text: "the scans", attachments: Array(files.prefix(3))), for: chat)
        #expect(store.omitted[chat] == nil && store.omittedWarning(chat) == nil)
    }

    /// "Attach voice recording" off is the owner's choice, never the budget: it is not reported. A recording the budget
    /// does take is.
    @Test func aRecordingTheSettingLeavesOutIsNotReportedButOneTheBudgetTakesIs() async throws {
        let store = await DraftStoreTests.store(nil)
        let clip = DraftStoreTests.clip(Self.bigBytes)
        let notKept = store.keep(ComposerDraft(text: "words", attachments: [clip.draftAttachment]), for: chat)
        #expect(notKept.isEmpty && store.omitted[chat] == nil, "the setting left it out, not the size limit")

        let tight = await DraftStoreTests.store(nil, limit: 30 * Self.megabyte)
        let picture = DraftStoreTests.picture(Self.bigBytes)
        let dropped = tight.keep(
            ComposerDraft(attachments: [picture, clip.draftAttachment]), for: chat, keepsAudio: true)
        #expect(dropped == [clip.draftAttachment.record])
        let warning = try #require(tight.omittedWarning(chat))
        #expect(warning.contains("1 voice recording"))
        #expect(tight.fileIDs(chat) == [picture.id], "the picture still fits")
    }

    @Test func theWarningNamesFilesAndCountsPicturesAndRecordings() {
        let file = DraftFileRecord(id: UUID(), kind: .file, name: "report.pdf", mediaType: "application/pdf", size: 10)
        let second = DraftFileRecord(id: UUID(), kind: .file, name: "notes.txt", mediaType: "text/plain", size: 5)
        let picture = DraftFileRecord(id: UUID(), kind: .picture, name: "picture", mediaType: "image/jpeg", size: 5)
        let clip = DraftFileRecord(id: UUID(), kind: .audio, name: "voice.m4a", mediaType: "audio/mp4", size: 5)
        let budget = "All drafts hold 64 MB together; add again from Photos or Files."
        #expect(DraftSizeWords.omitted([], limit: 64_000_000) == nil)
        #expect(DraftSizeWords.omitted([file], limit: 64_000_000)
            == "Not kept with this draft: report.pdf. \(budget)")
        #expect(DraftSizeWords.omitted([file, second, picture, clip], limit: 64_000_000)
            == "Not kept with this draft: report.pdf, notes.txt, 1 picture and 1 voice recording. \(budget)")
        #expect(DraftSizeWords.omitted([picture], limit: 64_500_000)?.contains("64.5 MB") == true,
            "a budget that is not a whole number of MB is not rounded")
    }
}

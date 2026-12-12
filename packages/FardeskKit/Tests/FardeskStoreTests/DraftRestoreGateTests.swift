import FardeskTestDaemon
import Foundation
import Testing
@testable import FardeskStore

/// A restored draft is sent whole or not at all (#414): while its files are still read back, no path may send, a restore
/// of a chat that was left never lands in another chat, and edits made meanwhile survive.
@MainActor
struct DraftRestoreGateTests {
    struct Item: Identifiable, Sendable, Equatable {
        let id: UUID
    }

    typealias Contents = ComposerContents<Item, Item>

    private let chat = DraftKey.chat(machineID: UUID(), sessionID: "s1")
    private let other = DraftKey.chat(machineID: UUID(), sessionID: "s2")

    /// A draft of text and two files kept by an earlier run, and a new run on the real folder whose file reads wait
    /// until the test lets them go on (`GatedDisk`): the read is the slow step, nothing else is changed.
    private func reopened() async -> (DraftStore, ComposerDraft, GatedDisk) {
        let folder = DraftStoreTests.folder()
        let draft = ComposerDraft(text: "look at these", attachments: [DraftStoreTests.file(), DraftStoreTests.file()])
        let first = await DraftStoreTests.store(folder)
        first.keep(draft, for: chat)
        DraftStoreTests.settle(first)
        let gated = GatedDisk(folder: folder)
        return (await DraftStoreTests.store(gated), draft, gated)
    }

    /// Lets both file reads of the draft go on.
    private static func release(_ gated: GatedDisk) {
        gated.gate.signal()
        gated.gate.signal()
    }

    private static func tray(_ draft: ComposerDraft) -> Contents.Attachments {
        Contents.Attachments(files: draft.attachments.map { Item(id: $0.id) })
    }

    @Test func theGateIsReadyOnlyWhenTheNewestRestoreOfTheShownChatCompleted() {
        var gate = DraftRestoreGate()
        #expect(gate.isReady(for: chat) && gate.isReady(for: nil))
        let first = gate.begin(chat)
        #expect(!gate.isReady(for: chat) && gate.isReady(for: other))
        let second = gate.begin(chat)
        let stale = gate.complete(first, current: chat)
        #expect(!stale, "a stale token changes nothing")
        #expect(!gate.isReady(for: chat))
        let newest = gate.complete(second, current: chat)
        #expect(newest && gate.isReady(for: chat))
        let left = gate.begin(chat)
        _ = gate.begin(other)
        let intoOther = gate.complete(left, current: other)
        let back = gate.complete(left, current: chat)
        #expect(!intoOther && !back, "a left chat's restore never lands")
    }

    /// Return or Send pressed while the files are still read: refused. Once they are back, exactly one message leaves,
    /// with the text (and what was typed meanwhile) and both files.
    @Test func sendWaitsForTheFilesAndThenSendsOneWholeMessage() async throws {
        let (store, saved, reads) = await reopened()
        var gate = DraftRestoreGate()
        var field = Contents(text: store.text(chat))
        let token = gate.begin(chat)
        #expect(field.text == "look at these", "the text is in the field at once")
        #expect(!field.canSend(ready: gate.isReady(for: chat)), "Send and Return are refused while the files load")
        let restoring = Task { await store.restore(chat) }
        try await reads.waitForRead("the store reads the first file")
        #expect(!field.canSend(ready: gate.isReady(for: chat)), "still refused while a file is read")
        field.text += " now"
        Self.release(reads)
        let restored = await restoring.value
        let completed = gate.complete(token, current: chat)
        #expect(completed)
        let dropped = field.attachments.mergeRestored(Self.tray(restored?.draft ?? ComposerDraft()), shownAtStart: [])
        #expect(dropped == 0 && restored?.unreadable == [])
        #expect(field.canSend(ready: gate.isReady(for: chat)))
        let sent = field.takeForSend()
        #expect(sent.text == "look at these now" && sent.attachments.ids == saved.attachments.map(\.id))
        #expect(!field.canSend(ready: true), "nothing is left for a second message")
    }

    /// The chat is left while its files load: they never land in the next chat's field.
    @Test func switchingChatsWhileLoadingKeepsTheOldFilesOutOfTheNewDraft() async throws {
        let (store, _, reads) = await reopened()
        var gate = DraftRestoreGate()
        let token = gate.begin(chat)
        let restoring = Task { await store.restore(chat) }
        try await reads.waitForRead("the store reads the first file")
        let next = gate.begin(other)
        Self.release(reads)
        _ = await restoring.value
        let old = gate.complete(token, current: other)
        #expect(!old, "the old restore is dropped")
        let fresh = gate.complete(next, current: other)
        #expect(fresh && gate.isReady(for: other))
    }

    /// A saved file that is gone: named in a line, the rest of the draft comes back and stays usable.
    @Test func anUnreadableSavedFileIsNamedAndTheRestComesBack() async throws {
        let folder = DraftStoreTests.folder()
        let picture = DraftStoreTests.picture()
        let notes = DraftStoreTests.file()
        let first = await DraftStoreTests.store(folder)
        first.keep(ComposerDraft(text: "kept", attachments: [picture, notes]), for: chat)
        DraftStoreTests.settle(first)
        try folder.remove(notes.id)
        let second = await DraftStoreTests.store(folder)
        let restored = try #require(await second.restore(chat))
        #expect(restored.draft.text == "kept" && restored.draft.attachments.map(\.id) == [picture.id])
        let missing = Dictionary(grouping: restored.unreadable, by: \.kind).mapValues { $0.map(\.name) }
        #expect(DraftRestoreWords.unreadable(missing) == "notes.txt of this draft could not be read.")
        #expect(DraftRestoreWords.unreadable([.picture: ["picture", "picture"], .audio: ["voice-1.m4a"]])
            == "2 pictures of this draft could not be read.\n1 voice recording of this draft could not be read.")
        #expect(DraftRestoreWords.unreadable([:]) == nil)
    }
}

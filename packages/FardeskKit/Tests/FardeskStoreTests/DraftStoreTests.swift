import FardeskTestDaemon
import Foundation
import Testing
@testable import FardeskStore

/// The draft store: kept per chat in memory, written after a pause or at once, read back after a restart.
@MainActor
struct DraftStoreTests {
    private let chat = DraftKey.chat(machineID: UUID(), sessionID: "s1")
    private let other = DraftKey.chat(machineID: UUID(), sessionID: "s2")

    static func folder() -> DraftFolder {
        DraftFolder(directory: TestRunFolder.path("fardesk-drafts-"))
    }

    static func picture(_ bytes: Int = 8) -> DraftAttachment {
        DraftAttachment(id: UUID(), kind: .picture, name: "picture-1.jpg", mediaType: "image/jpeg", data: Data(repeating: 7, count: bytes))
    }

    static func file() -> DraftAttachment {
        DraftAttachment(id: UUID(), kind: .file, name: "notes.txt", mediaType: "text/plain", data: Data("notes".utf8))
    }

    /// A loaded store on `folder`; writes are quick so a test can wait for them.
    static func store(_ folder: (any DraftFiles)?, limit: Int = DraftStore.byteLimit) async -> DraftStore {
        let store = DraftStore(files: folder, limit: limit, delay: 0.02)
        await store.load()
        return store
    }

    /// Writes what waits, then waits for the writer.
    static func settle(_ store: DraftStore) {
        store.flush()
        store.writer.flush()
    }

    @Test func aDraftIsKeptPerChatWithItsPicturesAndFiles() async {
        let store = await Self.store(nil)
        let draft = ComposerDraft(text: "half a thought", attachments: [Self.picture(), Self.file()])
        store.keep(draft, for: chat)
        #expect(store.hasDraft(chat) && !store.hasDraft(other))
        #expect(store.text(chat) == "half a thought" && store.text(other).isEmpty)
        #expect(store.fileIDs(chat) == draft.attachments.map(\.id) && store.fileIDs(other).isEmpty)
        #expect(await store.draft(chat) == draft)
        #expect(await store.draft(other) == nil)
    }

    @Test func emptyingTheFieldClearsTheDraft() async {
        let store = await Self.store(nil)
        store.keep(ComposerDraft(text: "typed"), for: chat)
        store.keep(ComposerDraft(text: "   "), for: chat)
        #expect(!store.hasDraft(chat))
        store.keep(ComposerDraft(), for: other)
        #expect(!store.hasDraft(other))
    }

    @Test func aRestartFindsTheTextThePicturesAndTheFiles() async throws {
        let folder = Self.folder()
        let draft = ComposerDraft(text: "kept", attachments: [Self.picture(), Self.file()])
        let first = await Self.store(folder)
        first.keep(draft, for: chat)
        Self.settle(first)

        let second = await Self.store(folder)
        #expect(second.hasDraft(chat) && second.text(chat) == "kept", "the text is there before any file is read")
        #expect(await second.draft(chat) == draft)
        #expect(folder.storedIDs() == Set(draft.attachments.map(\.id)))
    }

    @Test func typingIsWrittenOnceAfterAPause() async throws {
        let store = await Self.store(Self.folder())
        for text in ["h", "he", "hel", "hello"] { store.keep(ComposerDraft(text: text), for: chat) }
        #expect(store.writer.writes == 0, "nothing is written on a key")
        // The pause is 20 ms here; a busy test machine may take longer to run the write, never to write twice.
        try await eventually("the write after the pause", timeout: .seconds(5), every: .milliseconds(20)) { store.writer.writes > 0 }
        try await Task.sleep(for: .milliseconds(100))
        store.writer.flush()
        #expect(store.writer.writes == 1)
        store.keep(ComposerDraft(text: "hello"), for: chat)
        Self.settle(store)
        #expect(store.writer.writes == 1, "the same content is no change")
    }

    @Test func leavingTheChatWritesAtOnce() async {
        let folder = Self.folder()
        let store = await Self.store(folder)
        store.keep(ComposerDraft(text: "now"), for: chat)
        Self.settle(store)
        #expect(await Self.store(folder).text(chat) == "now")
    }

    @Test func aSentMessageClearsTheDraftAndItsFilesAtOnce() async {
        let folder = Self.folder()
        let store = await Self.store(folder)
        store.keep(ComposerDraft(text: "send me", attachments: [Self.picture()]), for: chat)
        store.setBanner(.quote(messageID: "m1", excerpt: "a quote"), for: chat)
        Self.settle(store)
        store.clear(chat)
        store.writer.flush()
        #expect(!store.hasDraft(chat) && store.banner(chat) == nil)
        #expect(folder.storedIDs().isEmpty, "the picture leaves the disk with the draft")
        #expect(!(await Self.store(folder).hasDraft(chat)))
        store.clear(other)
        #expect(store.writer.writes == 2, "clearing a chat without a draft writes nothing")
    }

    @Test func aSubmittedAnswerKeepsANewerDraftWithItsFileOnDisk() async {
        let folder = Self.folder()
        let picture = Self.picture()
        let store = await Self.store(folder)
        store.keep(ComposerDraft(text: "old words"), for: chat)
        // The owner typed a new draft and added a file while the answer was in flight.
        store.keep(ComposerDraft(text: "new words", attachments: [picture]), for: chat)
        store.clearSubmitted(ComposerDraft(text: "old words"), for: chat)
        Self.settle(store)
        let reopened = await Self.store(folder)
        #expect(reopened.text(chat) == "new words", "the newer draft survives the answer")
        #expect(await reopened.draft(chat)?.attachments.map(\.id) == [picture.id], "its file stays")
    }

    @Test func aSubmittedAnswerWithNothingNewerLeavesNoDraftOnDisk() async {
        let folder = Self.folder()
        let store = await Self.store(folder)
        store.keep(ComposerDraft(text: "old words"), for: chat)
        store.clearSubmitted(ComposerDraft(text: "old words"), for: chat)
        Self.settle(store)
        #expect(!(await Self.store(folder).hasDraft(chat)), "an answer with nothing typed after it leaves no draft")
    }

    @Test func aSubmittedAnswerRemovesOnlyItsOwnAttachments() async {
        let store = await Self.store(nil)
        let submitted = Self.picture()
        let newer = Self.picture()
        store.keep(ComposerDraft(text: "old words", attachments: [submitted, newer]), for: chat)
        store.clearSubmitted(ComposerDraft(text: "old words", attachments: [submitted]), for: chat)
        #expect(store.text(chat).isEmpty, "the submitted text is gone")
        #expect(store.fileIDs(chat) == [newer.id], "the file added while the answer was in flight stays")
    }

    @Test func aSubmittedAnswerWithTheSameWordsButANewerFileKeepsOnlyTheFile() async {
        let store = await Self.store(nil)
        let newer = Self.picture()
        store.keep(ComposerDraft(text: "old words"), for: chat)
        store.keep(ComposerDraft(text: "old words", attachments: [newer]), for: chat)
        store.clearSubmitted(ComposerDraft(text: "old words"), for: chat)
        #expect(store.hasDraft(chat) && store.text(chat).isEmpty, "the submitted text is gone")
        #expect(store.fileIDs(chat) == [newer.id], "the file added while the answer was in flight stays")
    }

    @Test func aSubmittedAnswerDoesNotTouchANewerBanner() async {
        let store = await Self.store(nil)
        store.keep(ComposerDraft(text: "old words"), for: chat)
        store.setBanner(.quote(messageID: "m2", excerpt: "a newer quote"), for: chat)
        store.clearSubmitted(ComposerDraft(text: "old words"), for: chat)
        #expect(!store.hasDraft(chat))
        #expect(store.banner(chat) == .quote(messageID: "m2", excerpt: "a newer quote"), "a newer quote made in flight stays")
    }

    @Test func aTextFromElsewhereReplacesTheTextKeepsThePicturesAndIsWrittenAtOnce() async {
        let folder = Self.folder()
        let store = await Self.store(folder)
        let picture = Self.picture()
        store.keep(ComposerDraft(text: "mine", attachments: [picture]), for: .coordinator)
        #expect(store.fillCount(.coordinator) == 0)
        store.setText("mine\n\nfind the chat about the footer", for: .coordinator)
        store.writer.flush()
        #expect(store.fillCount(.coordinator) == 1 && store.fillCount(chat) == 0)
        #expect(await store.draft(.coordinator) == ComposerDraft(text: "mine\n\nfind the chat about the footer", attachments: [picture]))
        #expect(await Self.store(folder).text(.coordinator) == "mine\n\nfind the chat about the footer", "no pause: on disk now")
        store.setText("into an empty composer", for: chat)
        #expect(store.text(chat) == "into an empty composer" && store.fileIDs(chat).isEmpty)
        store.setText(" ", for: chat)
        #expect(!store.hasDraft(chat) && store.fillCount(chat) == 2)
    }

    @Test func theComposerTakesTheFocusOnceAfterATextFromElsewhere() async {
        let store = await Self.store(nil)
        #expect(!store.takeFocusRequest(.coordinator))
        store.setText("find it", for: .coordinator)
        #expect(store.takeFocusRequest(.coordinator) && !store.takeFocusRequest(.coordinator))
        store.setText("find it", for: .coordinator)
        store.clear(.coordinator)
        #expect(!store.takeFocusRequest(.coordinator), "a sent or cleared draft asks for nothing")
        store.setText("find it", for: chat)
        store.removeAll()
        #expect(!store.takeFocusRequest(chat))
    }

    @Test func aDraftGoesAlongToTheChatsNewID() async {
        let store = await Self.store(nil)
        store.keep(ComposerDraft(text: "first words"), for: chat)
        store.setBanner(.edit(messageID: "m1", excerpt: "x"), for: chat)
        store.move(chat, to: other)
        #expect(!store.hasDraft(chat) && store.text(other) == "first words")
        #expect(store.banner(other) == .edit(messageID: "m1", excerpt: "x") && store.banner(chat) == nil)
        store.move(other, to: other)
        #expect(store.text(other) == "first words")
    }

    @Test func forgettingAMachineTakesOnlyItsDrafts() async {
        let folder = Self.folder()
        let store = await Self.store(folder)
        guard case .chat(let machine, _) = chat else { return }
        store.keep(ComposerDraft(text: "a"), for: chat)
        store.keep(ComposerDraft(text: "b"), for: other)
        store.keep(ComposerDraft(text: "c"), for: .coordinator)
        store.setBanner(.quote(messageID: "m", excerpt: "q"), for: chat)
        store.removeAll(on: machine)
        store.writer.flush()
        #expect(!store.hasDraft(chat) && store.banner(chat) == nil)
        let reread = await Self.store(folder)
        #expect(!reread.hasDraft(chat) && reread.hasDraft(other) && reread.hasDraft(.coordinator))
    }

    @Test func aWipeEmptiesMemoryAndDiskBeforeItReturns() async {
        let folder = Self.folder()
        let store = await Self.store(folder)
        store.keep(ComposerDraft(text: "secret", attachments: [Self.picture()]), for: chat)
        Self.settle(store)
        store.keep(ComposerDraft(text: "pending"), for: other)
        store.setBanner(.quote(messageID: "m", excerpt: "q"), for: other)
        store.removeAll()
        #expect(!FileManager.default.fileExists(atPath: folder.directory.path))
        #expect(!store.hasDraft(chat) && !store.hasDraft(other) && store.banners.isEmpty)
        store.writer.flush()
        #expect(!FileManager.default.fileExists(atPath: folder.directory.path), "no queued write brings a draft back")
    }

    @Test func thePastLimitDropsTheOldestDraftAndItsFiles() async {
        let folder = Self.folder()
        let store = await Self.store(folder, limit: 100)
        let start = Date()
        store.keep(ComposerDraft(text: "old", attachments: [Self.picture(60)]), for: chat, at: start)
        store.keep(ComposerDraft(text: "new", attachments: [Self.picture(60)]), for: other, at: start.addingTimeInterval(1))
        Self.settle(store)
        #expect(!store.hasDraft(chat) && store.hasDraft(other))
        #expect(folder.storedIDs().count == 1)
    }

    @Test func aFileGoneFromDiskIsLeftOutAndTheTextStays() async throws {
        let folder = Self.folder()
        let picture = Self.picture()
        let first = await Self.store(folder)
        first.keep(ComposerDraft(text: "words", attachments: [picture, Self.file()]), for: chat)
        Self.settle(first)
        try folder.remove(picture.id)
        let draft = await Self.store(folder).draft(chat)
        #expect(draft?.text == "words" && draft?.attachments.map(\.name) == ["notes.txt"])
    }

    @Test func nothingIsWrittenBeforeTheSavedDraftsWereRead() async throws {
        let folder = Self.folder()
        let first = await Self.store(folder)
        first.keep(ComposerDraft(text: "from the last run"), for: chat)
        Self.settle(first)

        let second = DraftStore(files: folder, delay: 0.01)
        second.keep(ComposerDraft(text: "typed before the read"), for: other)
        second.flush()
        second.writer.flush()
        #expect(second.writer.writes == 0, "a write now would drop the draft of the last run")
        await second.load()
        second.writer.flush()
        #expect(second.text(chat) == "from the last run" && second.text(other) == "typed before the read")
        let third = await Self.store(folder)
        #expect(third.hasDraft(chat) && third.hasDraft(other))
    }

    @Test func whatThisRunChangedBeforeTheReadStaysAsItIs() async {
        let folder = Self.folder()
        guard case .chat(let machine, _) = other else { return }
        let first = await Self.store(folder)
        first.keep(ComposerDraft(text: "old"), for: chat)
        first.keep(ComposerDraft(text: "of a forgotten machine"), for: other)
        Self.settle(first)

        let second = DraftStore(files: folder)
        second.clear(chat)
        second.removeAll(on: machine)
        await second.load()
        await second.load()
        #expect(!second.hasDraft(chat) && !second.hasDraft(other))
    }

    @Test func anUnreadableIndexIsNoDraftAndIsSaid() async throws {
        let folder = Self.folder()
        try folder.writeIndex(Data("not json".utf8))
        let said = Said()
        let store = DraftStore(files: folder) { what, _ in said.append(what) }
        await store.load()
        #expect(!store.hasDraft(chat))
        #expect(said.all == ["read the drafts"])
    }

    @Test func aFailedWriteOrWipeIsSaid() async {
        let disk = FailingDisk()
        let said = Said()
        let store = DraftStore(files: disk, delay: 0.01) { what, _ in said.append(what) }
        await store.load()
        store.keep(ComposerDraft(text: "x", attachments: [Self.picture()]), for: chat)
        Self.settle(store)
        store.removeAll()
        #expect(said.all == ["keep the drafts", "clear the drafts"])
    }

    @Test func aWipeDuringAReadBringsNothingBack() async throws {
        let folder = Self.folder()
        let first = await Self.store(folder)
        first.keep(ComposerDraft(text: "x", attachments: [Self.picture()]), for: chat)
        Self.settle(first)
        let gated = GatedDisk(folder: folder)
        let second = await Self.store(gated)
        let read = Task { await second.draft(chat) }
        try await gated.waitForRead("the store reads the picture file")
        // The file is read now; its answer reaches the store only after the wipe below.
        gated.gate.signal()
        second.removeAll()
        #expect(await read.value == nil)
    }
}

/// A folder whose file reads (or, with `gatesIndexWrites`, whose index writes) wait until the test lets them go on (the
/// drafts and the kept outbox use it).
struct GatedDisk: DraftFiles {
    let folder: DraftFolder
    var gatesIndexWrites = false
    let started = DispatchSemaphore(value: 0)
    let gate = DispatchSemaphore(value: 0)
    func readStarted() -> Bool { started.wait(timeout: .now()) == .success }
    /// Returns once a gated read or write has started and waits at the gate.
    @MainActor func waitForRead(_ what: String) async throws {
        do {
            try await eventually(what, timeout: .seconds(5)) { readStarted() }
        } catch {
            // A read that starts after the deadline must not block its thread for the rest of the run.
            gate.signal()
            throw error
        }
    }
    private func wait(_ gated: Bool) {
        guard gated else { return }
        started.signal()
        gate.wait()
    }
    func readIndex() throws -> Data? { try folder.readIndex() }
    func writeIndex(_ data: Data) throws {
        wait(gatesIndexWrites)
        try folder.writeIndex(data)
    }
    func read(_ id: UUID) -> Data? {
        wait(!gatesIndexWrites)
        return folder.read(id)
    }
    func write(_ data: Data, for id: UUID) throws { try folder.write(data, for: id) }
    func remove(_ id: UUID) throws { try folder.remove(id) }
    func storedIDs() -> Set<UUID> { folder.storedIDs() }
    func removeAll() throws { try folder.removeAll() }
    func setAside() throws { try folder.setAside() }
}

/// What a store or a keeper said went wrong, in order.
final class Said: @unchecked Sendable {
    private let lock = NSLock()
    private var said: [String] = []
    func append(_ what: String) { lock.withLock { said.append(what) } }
    var all: [String] { lock.withLock { said } }
}

/// A disk that refuses every write.
private struct FailingDisk: DraftFiles {
    struct Refused: Error {}
    func readIndex() throws -> Data? { nil }
    func writeIndex(_ data: Data) throws { throw Refused() }
    func read(_ id: UUID) -> Data? { nil }
    func write(_ data: Data, for id: UUID) throws { throw Refused() }
    func remove(_ id: UUID) throws { throw Refused() }
    func storedIDs() -> Set<UUID> { [] }
    func removeAll() throws { throw Refused() }
    func setAside() throws { throw Refused() }
}

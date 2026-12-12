import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

/// #321: the kept outbox on a real folder when the disk misbehaves. An index that cannot be read is set aside with its
/// files, never cleaned up as an empty outbox; a write that failed keeps its bytes until a later write puts them down.
@MainActor
struct OutboxKeeperDiskTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s1")
    private let picture = OutgoingAttachment(source: .data(Data([7, 7, 7])), mediaType: "image/png", filename: "picture-1.png")

    private static func folder() -> DraftFolder {
        DraftFolder(directory: FileManager.default.temporaryDirectory.appending(path: "fardesk-outbox-\(UUID().uuidString)", directoryHint: .isDirectory))
    }

    /// What a keeper on `files` reads back, as a new start of the app does.
    private func restored(from files: any DraftFiles) async -> [PendingMessage] {
        let box = Restored()
        await OutboxKeeper(files: files).load(waitingFor: { _ in "Studio" }, restore: { box.messages = $0 })
        return box.messages
    }

    @Test func anIndexThatCannotBeReadIsSetAsideWithItsFiles() async throws {
        let folder = Self.folder()
        let keptFile = UUID()
        let broken = Data(#"{"messages":[{"state":{"later":{}}}]}"#.utf8)
        try folder.writeIndex(broken)
        try folder.write(Data([1, 2, 3]), for: keptFile)
        let said = Said()
        let keeper = OutboxKeeper(files: folder) { what, _ in said.append(what) }
        await keeper.load(waitingFor: { _ in "Studio" }, restore: { _ in })
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "new", attachments: [picture]), to: ref, kind: .reply, at: Date())
        outbox.set(id, .failed("refused"))
        keeper.keep(outbox.messages)
        keeper.writer.flush()

        #expect(said.all == ["read the outbox"], "never silent")
        let aside = try #require(try FileManager.default.contentsOfDirectory(at: folder.directory, includingPropertiesForKeys: nil)
            .first { $0.lastPathComponent.hasPrefix(DraftFolder.setAsidePrefix) }, "the unreadable outbox is kept aside")
        #expect(try Data(contentsOf: aside.appending(path: "index.json")) == broken)
        #expect(try Data(contentsOf: aside.appending(path: "files/\(keptFile.uuidString)")) == Data([1, 2, 3]), "its file was not cleaned up")
        let next = await restored(from: folder)
        #expect(next.map(\.text) == ["new"], "the new outbox is written next to it")
        #expect(try next.first?.message.attachments.first?.bytes() == Data([7, 7, 7]))
    }

    @Test func aFirstWriteThatFailsIsPutDownByTheNextSave() async throws {
        let folder = Self.folder()
        let disk = FirstWriteFails(folder: folder)
        let said = Said()
        let keeper = OutboxKeeper(files: disk) { what, _ in said.append(what) }
        await keeper.load(waitingFor: { _ in "Studio" }, restore: { _ in })
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "look", attachments: [picture]), to: ref, kind: .reply, at: Date())
        outbox.set(id, .queued(waitingFor: "Studio"))
        keeper.keep(outbox.messages)
        keeper.writer.flush()
        #expect(said.all == ["keep the outbox"], "the failed write is reported")

        outbox.set(id, .failed("refused"))
        keeper.keep(outbox.messages)
        keeper.writer.flush()
        let next = await restored(from: folder)
        let message = try #require(next.first)
        #expect(message.state == .failed("refused"), "it keeps its own reason, not the one of lost files")
        #expect(try message.message.attachments.first?.bytes() == Data([7, 7, 7]), "the picture is on the disk")
    }

    /// SFO-8: a wipe (logout, remote wipe) while the start still reads the kept outbox: nothing of before comes back.
    @Test func aWipeWhileTheStartReadsRestoresNothing() async throws {
        let folder = Self.folder()
        let first = OutboxKeeper(files: folder)
        await first.load(waitingFor: { _ in "Studio" }, restore: { _ in })
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "look", attachments: [picture]), to: ref, kind: .reply, at: Date())
        outbox.set(id, .queued(waitingFor: "Studio"))
        first.keep(outbox.messages)
        first.writer.flush()

        let gated = GatedDisk(folder: folder)
        let second = OutboxKeeper(files: gated)
        let box = Restored()
        let load = Task { await second.load(waitingFor: { _ in "Studio" }, restore: { box.messages = $0 }) }
        try await gated.waitForRead("the keeper reads the picture file")
        // The file is read now; its answer reaches the keeper only after the wipe below.
        gated.gate.signal()
        second.removeAll()
        await load.value
        #expect(box.messages.isEmpty, "the messages of before the wipe stay gone")
    }
}

@MainActor
private final class Restored {
    var messages: [PendingMessage] = []
}

/// A real folder whose first file write fails, as on a full disk.
private final class FirstWriteFails: DraftFiles, @unchecked Sendable {
    struct Full: Error {}
    let folder: DraftFolder
    private let lock = NSLock()
    private var failed = false

    init(folder: DraftFolder) { self.folder = folder }

    func write(_ data: Data, for id: UUID) throws {
        let first = lock.withLock { defer { failed = true }; return !failed }
        if first { throw Full() }
        try folder.write(data, for: id)
    }
    func storedIDs() -> Set<UUID> { folder.storedIDs() }
    func setAside() throws { try folder.setAside() }
    func readIndex() throws -> Data? { try folder.readIndex() }
    func read(_ id: UUID) -> Data? { folder.read(id) }
    func removeAll() throws { try folder.removeAll() }
    func writeIndex(_ data: Data) throws { try folder.writeIndex(data) }
    func remove(_ id: UUID) throws { try folder.remove(id) }
}

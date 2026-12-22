import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// CXA-7: a sent draft leaves the disk only after its message is in the kept outbox on disk. Before, the two writers
/// raced, and an app killed in between had lost the message from both.
@MainActor
struct DraftToOutboxTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s1")

    /// A model on the sandbox's folders whose kept outbox writes its index only when the test lets it.
    private func model(_ sandbox: StoreSandbox, outbox: GatedDisk) async -> AppModel {
        let configuration = AppModelConfiguration(
            machinesFile: sandbox.machinesFile, tokens: sandbox.keychainTokens, cache: sandbox.cache, deviceName: "Test Device",
            drafts: sandbox.drafts, outbox: outbox)
        let model = AppModel(configuration: configuration)
        await model.drafts.load()
        await model.outboxKeeper.load(waitingFor: { _ in "Studio" }, restore: { _ in })
        return model
    }

    /// The words are on disk on the drafts' side: as the draft, or as the copy kept until the outbox has the message.
    private func draftOnDisk(_ sandbox: StoreSandbox) throws -> Bool {
        guard let data = try sandbox.drafts.readIndex() else { return false }
        let text = String(decoding: data, as: UTF8.self)
        return text.contains("Run the tests again.")
    }

    private func messagesOnDisk(_ sandbox: StoreSandbox) throws -> Int {
        guard let data = try sandbox.outbox.readIndex() else { return 0 }
        return try FardeskJSON.makeDecoder().decode(OutboxIndex.self, from: data).records.count
    }

    @Test func theDraftStaysOnDiskUntilItsMessageIsInTheKeptOutbox() async throws {
        try await StoreSandbox.with { sandbox in
            let outbox = GatedDisk(folder: sandbox.outbox, gatesIndexWrites: true)
            let model = await model(sandbox, outbox: outbox)
            model.drafts.keep(ComposerDraft(text: "Run the tests again.", attachments: []), for: DraftKey(ref))
            model.drafts.flush()
            model.drafts.writer.flush()
            #expect(try draftOnDisk(sandbox))

            // What `submit` does: the outbox takes the message, the composer's draft goes.
            let id = model.outbox.add(OutgoingMessage(text: "Run the tests again."), to: ref, kind: .reply, at: Date())
            try await outbox.waitForRead("the outbox writes its index")
            model.outboxTook(ref, id, from: .composer)
            model.drafts.writer.flush()
            #expect(try draftOnDisk(sandbox), "killed now, the draft brings the words back")

            outbox.gate.signal()
            model.outboxKeeper.writer.flush()
            #expect(try messagesOnDisk(sandbox) == 1, "the message is in the kept outbox")
            let left = try await waitUntil { await MainActor.run {
                model.drafts.writer.flush()
                return (try? self.draftOnDisk(sandbox)) == false
            } }
            #expect(left, "and only then the draft left the disk")
        }
    }

    // MARK: #468, a write that fails

    private let picture = OutgoingAttachment(source: .data(Data([7, 7, 7])), mediaType: "image/png", filename: "picture-1.png")

    private func setWritable(_ writable: Bool, _ folder: DraftFolder) throws {
        let permissions = writable ? 0o700 : 0o500
        for url in [folder.directory, folder.directory.appending(path: "files")] where FileManager.default.fileExists(atPath: url.path) {
            try FileManager.default.setAttributes([.posixPermissions: permissions], ofItemAtPath: url.path)
        }
    }

    /// A started model that sends to a computer nobody answers for, with a draft on disk that it just submitted while
    /// the outbox folder could not be written.
    private func submitWithBrokenOutbox(_ sandbox: StoreSandbox) async throws -> (AppModel, SessionRef) {
        let (model, machines) = try await sandbox.startedModelWithDeadMachines(["Studio"])
        let chat = SessionRef(machineID: machines[0].id, sessionID: "s1")
        let attachment = DraftAttachment(id: UUID(), kind: .picture, name: "picture-1.png", mediaType: "image/png", data: Data([7, 7, 7]))
        model.drafts.keep(ComposerDraft(text: "Run the tests again.", attachments: [attachment]), for: DraftKey(chat))
        model.drafts.flush()
        model.drafts.writer.flush()
        try FileManager.default.createDirectory(at: sandbox.outbox.directory, withIntermediateDirectories: true)
        try setWritable(false, sandbox.outbox)
        _ = await model.submit(OutgoingMessage(text: "Run the tests again.", attachments: [picture]), to: chat, from: .composer)
        model.outboxKeeper.writer.flush()
        model.drafts.writer.flush()
        return (model, chat)
    }

    @Test func aFailedOutboxWriteKeepsARecoverableCopyOnDisk() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, chat) = try await submitWithBrokenOutbox(sandbox)
            defer { try? setWritable(true, sandbox.outbox) }
            try await Task.sleep(for: .milliseconds(200))
            model.drafts.writer.flush()
            model.stop()

            let next = AppModel(configuration: sandbox.configuration())
            await next.start()
            let draft = await next.drafts.draft(DraftKey(chat))
            #expect(next.outbox.pending(for: chat).isEmpty, "the outbox never got to disk")
            #expect(draft?.text == "Run the tests again.", "so the words are the draft again")
            #expect(draft?.attachments.map(\.data) == [Data([7, 7, 7])], "with the picture")
            next.stop()
        }
    }

    @Test func aWriteThatWorksLaterLeavesOneMessageAndNoStaleDraft() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, chat) = try await submitWithBrokenOutbox(sandbox)
            defer { try? setWritable(true, sandbox.outbox) }
            model.drafts.keep(ComposerDraft(text: "typed since"), for: DraftKey(chat))
            model.drafts.flush()
            try setWritable(true, sandbox.outbox)
            model.outboxKeeper.writer.flush()
            model.outboxKeeper.writer.flush()
            let settled = try await waitUntil { await MainActor.run {
                model.drafts.writer.flush()
                return (try? self.draftOnDisk(sandbox)) == false
            } }
            #expect(settled, "the copy goes once the message is on disk")
            model.stop()

            let next = AppModel(configuration: sandbox.configuration())
            await next.start()
            #expect(next.outbox.pending(for: chat).map(\.text) == ["Run the tests again."], "exactly one pending message")
            #expect(next.drafts.text(DraftKey(chat)) == "typed since", "and only the newer draft")
            next.stop()
        }
    }

    /// The computer gave a new chat another id: words that never reached the outbox's file come back in that chat.
    @Test func theCopyFollowsAChatToItsNewId() async throws {
        try await StoreSandbox.with { sandbox in
            let store = DraftStore(files: sandbox.drafts)
            await store.load()
            let real = SessionRef(machineID: ref.machineID, sessionID: "s2")
            var outbox = Outbox()
            let id = outbox.add(OutgoingMessage(text: "first words"), to: ref, kind: .reply, at: Date())
            store.handOff(try #require(outbox.message(id)), from: DraftKey(ref))
            store.move(DraftKey(ref), to: DraftKey(real))
            store.recoverHandoffs(restored: [], pending: [])
            #expect(store.text(DraftKey(real)) == "first words")
            #expect(!store.hasDraft(DraftKey(ref)))
        }
    }

    /// A draft file of a build before handoffs loads, and a build before them reads the drafts of a file with one.
    @Test func theDraftIndexReadsBothWaysAcrossBuilds() throws {
        let encodedKey = String(decoding: try FardeskJSON.makeEncoder().encode(DraftKey(SessionRef(machineID: UUID(uuidString: "00000000-0000-0000-0000-000000000001")!, sessionID: "s1"))), as: UTF8.self)
        let old = #"{"drafts":[{"key":\#(encodedKey),"text":"old words","files":[],"updated":"2026-12-01T10:00:00Z"}]}"#
        var index = try FardeskJSON.makeDecoder().decode(DraftIndex.self, from: Data(old.utf8))
        #expect(index.entries.values.map(\.text) == ["old words"] && index.handoffs.isEmpty)

        let taken = try #require(index.entries.values.first)
        index.handOff(UUID(), taken)
        struct OldIndex: Decodable { let drafts: [DraftEntry] }
        let written = try FardeskJSON.makeEncoder().encode(index)
        #expect(try FardeskJSON.makeDecoder().decode(OldIndex.self, from: written).drafts.map(\.text) == ["old words"])
        #expect(try FardeskJSON.makeDecoder().decode(DraftIndex.self, from: written) == index)
    }
}

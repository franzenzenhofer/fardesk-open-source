import FardeskFixtures
import FardeskModels
@testable import FardeskStore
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

    private func draftOnDisk(_ sandbox: StoreSandbox) throws -> Bool {
        guard let data = try sandbox.drafts.readIndex() else { return false }
        return try FardeskJSON.makeDecoder().decode(DraftIndex.self, from: data).contains(DraftKey(ref))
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
            model.outbox.add(OutgoingMessage(text: "Run the tests again."), to: ref, kind: .reply, at: Date())
            try await outbox.waitForRead("the outbox writes its index")
            model.outboxTook(ref)
            model.drafts.writer.flush()
            #expect(try draftOnDisk(sandbox), "killed now, the draft brings the words back")

            outbox.gate.signal()
            model.outboxKeeper.writer.flush()
            model.drafts.writer.flush()
            #expect(try messagesOnDisk(sandbox) == 1, "the message is in the kept outbox")
            #expect(try !draftOnDisk(sandbox), "and only then the draft left the disk")
        }
    }
}

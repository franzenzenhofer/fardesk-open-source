import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Observation
import Testing

/// The run-4 findings: a repeated text must not be mistaken for the old row, and the New Session sheet reads a small list.
@MainActor
struct SendReconcileTests {
    @Test func aRowThatWasAlreadyThereIsNeverTheMessageArriving() throws {
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        let sentAt = Date()
        let old = try Fixtures.userRow("Reply only: ok", id: "first-prompt", at: sentAt.addingTimeInterval(-5))
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "Reply only: ok"), to: ref, kind: .reply, at: sentAt, knownRows: ["first-prompt"])
        outbox.set(id, .sent)
        outbox.reconcile(ref, rows: [old])
        #expect(outbox.message(id) != nil && !outbox.isDelivered(rowID: "first-prompt"), "the first prompt has the same words but was there before")
        let arrived = try Fixtures.userRow("Reply only: ok", id: "second", at: sentAt.addingTimeInterval(1))
        outbox.reconcile(ref, rows: [old, arrived])
        #expect(outbox.message(id) == nil && outbox.isDelivered(rowID: "second") && !outbox.isDelivered(rowID: "first-prompt"))
    }

    private static let ref = SessionRef(machineID: UUID(), sessionID: "s")
    private static let sentAt = Date()

    /// An outbox with one message of `text` and a picture, written at `sentAt`.
    private static func withPicture(_ text: String) -> (Outbox, UUID) {
        let picture = OutgoingAttachment(source: .data(Data([1, 2, 3])), mediaType: "image/png", filename: "a.png")
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: text, attachments: [picture]), to: ref, kind: .reply, at: sentAt)
        return (outbox, id)
    }

    /// #327: while the pictures upload the text has not left this device, so a row with the same words (typed on another
    /// device) is not this message. Once the text goes, its row is it.
    @Test func aMatchingRowWhileThePicturesUploadKeepsTheMessage() throws {
        var (outbox, id) = Self.withPicture("the same words from two devices")
        _ = outbox.startAttempt(id, at: Self.sentAt)
        let other = try Fixtures.userRow("the same words from two devices", id: "other-device", at: Self.sentAt.addingTimeInterval(1))
        outbox.reconcile(Self.ref, rows: [other])
        #expect(outbox.message(id) != nil && !outbox.isDelivered(rowID: "other-device"), "uploading: the row is somebody else's")
        outbox.textGoes(id)
        let ours = try Fixtures.userRow("the same words from two devices\nAttached image: /tmp/a.png", id: "ours", at: Self.sentAt.addingTimeInterval(2))
        outbox.reconcile(Self.ref, rows: [ours])
        #expect(outbox.message(id) == nil && outbox.isDelivered(rowID: "ours"))
    }

    /// #327: the row of a message with files carries their `Attached ...` lines; a short text is compared without them.
    @Test func aShortTextWithAPictureReconcilesWithItsRow() throws {
        var (outbox, id) = Self.withPicture("look")
        outbox.set(id, .delivered)
        let row = try Fixtures.userRow("look\nAttached image: /tmp/a.png", id: "u1", at: Self.sentAt.addingTimeInterval(1))
        outbox.reconcile(Self.ref, rows: [row])
        #expect(outbox.message(id) == nil && outbox.isDelivered(rowID: "u1"))
    }

    @Test func theSameWordsSentTwiceThroughARealHubMarkTheNewRowOnly() async throws {
        try await HubRig.with { rig in
            try await StoreSandbox.with { sandbox in
                let model = try await sandbox.startedHubModel(for: rig)
                let peer = HubIdentity.machineID(name: HubRig.peerName)
                try await model.waitUntilOnline(peer)
                let ref = SessionRef(machineID: peer, sessionID: SeedSession.hookSessionID)
                await model.openSession(ref)
                let existing = model.feeds.feed(for: SessionRef(machineID: peer, sessionID: ref.sessionID)).activities.compactMap { row -> (String, String)? in
                    if case .user(let user) = row { (user.id, user.text) } else { nil }
                }
                let (oldID, text) = try #require(existing.first)
                _ = await model.submit(OutgoingMessage(text: text), to: ref)
                #expect(model.outbox.pending(for: ref).count == 1)
                try await Task.sleep(for: .milliseconds(300))
                #expect(model.outbox.pending(for: ref).count == 1, "the old row with the same words does not settle it")
                // The machine refuses the seeded session, so the send ended failed; the row below stands for a send it took.
                model.outbox.set(try #require(model.outbox.pending(for: ref).first?.id), .sent)
                try rig.peer.appendUserPrompt(text, toSession: SeedSession.hookSessionID)
                let settled = try await waitUntil { await MainActor.run { model.outbox.pending(for: ref).isEmpty } }
                #expect(settled && !model.outbox.isDelivered(rowID: oldID))
                model.stop()
            }
        }
    }

    @Test func theNewSessionSheetsListChangesWhenMachinesChangeNotWhenActivityFlows() async throws {
        try await StoreSandbox.with { sandbox in
            let endpoint = Fixtures.endpoint("Studio")
            var list = MachineList()
            list.add(endpoint)
            try sandbox.machinesFile.save(list)
            try sandbox.keychainTokens.save("token", endpoint.id)
            let model = AppModel(configuration: sandbox.configuration())
            await model.start()
            #expect(model.onlineMachines.isEmpty)
            model.apply(try Fixtures.event("helloWithSessions"), from: endpoint.id)
            #expect(model.onlineMachines.map(\.name) == ["Studio"] && model.onlineMachines.first?.models.isEmpty == false)

            let woken = Woken()
            withObservationTracking { _ = model.onlineMachines } onChange: { woken.hit() }
            model.apply(try Fixtures.event("activity_assistant"), from: endpoint.id)
            model.apply(.ping(ts: Date().addingTimeInterval(60)), from: endpoint.id)
            #expect(!woken.fired, "activity and pings do not rebuild the sheet")
            model.markOffline(endpoint.id)
            #expect(model.onlineMachines.isEmpty && woken.fired)
            model.stop()
        }
    }
}

private final class Woken: @unchecked Sendable {
    private let lock = NSLock()
    private var flag = false
    func hit() { lock.withLock { flag = true } }
    var fired: Bool { lock.withLock { flag } }
}

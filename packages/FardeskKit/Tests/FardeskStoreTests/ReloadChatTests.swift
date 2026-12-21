import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Actions > More > Reload chat (owner, 2026-11-22): everything this device holds for a stuck chat goes, so the
/// screen can only show what the machine has. The machine here never answers, so only the local part runs.
@MainActor
struct ReloadChatTests {
    @Test func reloadDropsCachedRowsAndTheCacheFileButKeepsEveryMessageThePageDoesNotShow() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await sandbox.startedModelWithSessions()
            let ref = SessionRef(machineID: endpoint.id, sessionID: "sess_2c84be")
            let rows = [try Fixtures.activity("assistant")]
            model.feeds.restore(FeedSnapshot(activities: rows, nextBefore: nil), for: ref)
            try sandbox.cache.saveFeed(FeedSnapshot(activities: rows, nextBefore: nil), machineID: ref.machineID, sessionID: ref.sessionID)
            let stuck = model.outbox.add(OutgoingMessage(text: "See attached."), to: ref, kind: .reply, at: Date())
            model.outbox.set(stuck, .sent)
            let unsent = model.outbox.add(OutgoingMessage(text: "still here"), to: ref, kind: .reply, at: Date())
            model.outbox.set(unsent, .failed("no route"))

            await model.reloadChat(ref)

            #expect(model.feeds.feed(for: ref).activities.isEmpty, "the old rows are gone")
            #expect(model.outbox.message(stuck) != nil, "a bubble the fresh page does not show as a row stays (#446)")
            #expect(model.outbox.message(unsent) != nil, "a message that never left the phone stays")
            #expect(sandbox.cache.loadFeed(machineID: ref.machineID, sessionID: ref.sessionID) == nil, "the cached chat file is gone")
            model.stop()
        }
    }

    /// The fresh page shows the message as a row: its bubble goes (reconcile after the page), as dropSent did.
    @Test func aBubbleTheFreshPageShowsAsARowGoes() throws {
        var outbox = Outbox()
        let ref = SessionRef(machineID: UUID(), sessionID: "s")
        let sentAt = Date(timeIntervalSince1970: 1_800_000_000)
        let shown = outbox.add(OutgoingMessage(text: "the words of a message"), to: ref, kind: .reply, at: sentAt)
        let lost = outbox.add(OutgoingMessage(text: "another message nobody saw"), to: ref, kind: .reply, at: sentAt)
        outbox.set(shown, .sent)
        outbox.set(lost, .sent)
        outbox.reconcile(ref, rows: [try Fixtures.userRow("the words of a message", id: "u1", at: sentAt.addingTimeInterval(3))])
        #expect(outbox.message(shown) == nil)
        #expect(outbox.message(lost)?.state == .sent)
    }
}

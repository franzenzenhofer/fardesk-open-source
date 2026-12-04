import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// M35: an HTTP page that was asked for before the stream said something newer must not put the older state back.
@MainActor
struct StaleReadTests {
    private let at = Date(timeIntervalSince1970: 1_800_000_000)

    private func page(_ rows: [Activity], nextBefore: String?) throws -> ActivityPage {
        struct Wire: Encodable {
            let items: [Activity]
            let nextBefore: String?
        }
        let data = try FardeskJSON.makeEncoder().encode(Wire(items: rows, nextBefore: nextBefore))
        return try FardeskJSON.makeDecoder().decode(ActivityPage.self, from: data)
    }

    private func words(_ feed: SessionFeed, of id: String) -> String? {
        for case .user(let user) in feed.activities where user.id == id { return user.text }
        return nil
    }

    private func olderPage() throws -> ActivityPage {
        try page([try Fixtures.userRow("older word", id: "u1", at: at), try Fixtures.userRow("earlier", id: "u0", at: at.addingTimeInterval(-10))], nextBefore: "u0")
    }

    @Test func fillingInKeepsTheRowsTheFeedAlreadyHoldsAndAddsOnlyTheMissingOnes() throws {
        var feed = SessionFeed()
        feed.upsert(try Fixtures.userRow("newer word", id: "u1", at: at))
        var overwritten = feed
        overwritten.refresh(with: try olderPage())
        #expect(words(overwritten, of: "u1") == "older word", "a plain refresh puts the older row back: why the guard exists")

        let changed = feed.fillIn(from: try olderPage())
        #expect(changed)
        #expect(words(feed, of: "u1") == "newer word", "the stream's row is the newer word")
        #expect(words(feed, of: "u0") == "earlier", "a row the feed did not hold is added")
        #expect(feed.nextBefore == "u0", "the page's cursor is taken when nothing older is held")
    }

    @Test func aPageReadBeforeTheStreamDeliveredARowDoesNotOverwriteIt() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await sandbox.startedModelWithSessions()
            let ref = SessionRef(machineID: endpoint.id, sessionID: "s1")
            let readAt = model.feedGeneration(ref)
            let live = StreamEvent.activity(sessionId: "s1", activity: try Fixtures.userRow("newer word", id: "u1", at: at))
            model.noteStreamEvent(live, from: endpoint.id)
            model.apply(live, from: endpoint.id)

            model.refreshFeed(with: try olderPage(), of: ref, readAt: readAt)

            #expect(words(model.feeds.feed(for: ref), of: "u1") == "newer word")
            model.stop()
        }
    }

    @Test func aPageReadAfterTheLastStreamRowIsTheNewestWordAndReplacesIt() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await sandbox.startedModelWithSessions()
            let ref = SessionRef(machineID: endpoint.id, sessionID: "s1")
            let live = StreamEvent.activity(sessionId: "s1", activity: try Fixtures.userRow("stream word", id: "u1", at: at))
            model.noteStreamEvent(live, from: endpoint.id)
            model.apply(live, from: endpoint.id)

            model.refreshFeed(with: try olderPage(), of: ref, readAt: model.feedGeneration(ref))

            #expect(words(model.feeds.feed(for: ref), of: "u1") == "older word", "nothing came in after the read started")
            model.stop()
        }
    }

    @Test func onlyEventsThatChangeStateMoveTheCounts() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoint) = try await sandbox.startedModelWithSessions()
            let before = model.machineGeneration(endpoint.id)
            model.noteStreamEvent(.ping(ts: at), from: endpoint.id)
            #expect(model.machineGeneration(endpoint.id) == before, "a ping says nothing a read could undo")
            model.noteStreamEvent(try Fixtures.event("helloWithSessions"), from: endpoint.id)
            #expect(model.machineGeneration(endpoint.id) == before + 1)
            model.stop()
        }
    }
}

import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Observation
import Testing

/// An approval card leaves the moment the user answers it, before the network round trip, and comes back on a refusal.
@MainActor
struct AnsweredRequestTests {
    private func feedWithRequests() throws -> SessionFeed {
        let feed = SessionFeed(page: try Fixtures.page("everyActivityKind"))
        try #require(!feed.pendingRequests.isEmpty)
        return feed
    }

    /// The machine's own word after the answer: the same request, no longer open.
    private func closed(_ activity: Activity) throws -> Activity {
        let encoded = try FardeskJSON.makeEncoder().encode(activity)
        var object = try #require(JSONSerialization.jsonObject(with: encoded) as? [String: Any])
        object["state"] = "answered"
        return try FardeskJSON.makeDecoder().decode(Activity.self, from: JSONSerialization.data(withJSONObject: object))
    }

    @Test func aMarkedRequestLeavesThePendingCardsAndAnUndoBringsItBack() throws {
        var feed = try feedWithRequests()
        let before = feed
        let card = try #require(feed.pendingRequests.first)
        let requestID = try #require(card.requestID)
        let marked = feed.markAnswered(requestID)
        #expect(marked)
        #expect(!feed.pendingRequests.contains { $0.id == card.id }, "the card is gone at once")
        #expect(!feed.terminalRequests.contains { $0.requestID == requestID })
        #expect(feed.rows == before.rows && feed.blocks == before.blocks, "the rows of the chat do not change")
        #expect(feed.hasAnsweredRequests && feed != before, "the change is a change: observers are woken")
        let markedTwice = feed.markAnswered(requestID)
        #expect(!markedTwice, "marking twice changes nothing")
        let unmarked = feed.unmarkAnswered(requestID)
        #expect(unmarked)
        #expect(feed == before && feed.pendingRequests == before.pendingRequests && !feed.hasAnsweredRequests)
    }

    @Test func theMachinesOwnRowForTheRequestEndsTheMarkAndAnOpenRowKeepsItHidden() throws {
        var feed = try feedWithRequests()
        let card = try #require(feed.pendingRequests.first)
        let requestID = try #require(card.requestID)
        feed.markAnswered(requestID)
        let again = feed.upsert(card)
        #expect(!again, "the same open row again changes nothing")
        #expect(!feed.pendingRequests.contains { $0.id == card.id }, "an open row does not bring the card back")
        let ended = feed.upsert(try closed(card))
        #expect(ended)
        #expect(!feed.hasAnsweredRequests && !feed.pendingRequests.contains { $0.id == card.id })
    }

    @Test func aNewestPageThatNoLongerListsTheRequestEndsTheMark() throws {
        var feed = try feedWithRequests()
        let card = try #require(feed.pendingRequests.first)
        feed.markAnswered(try #require(card.requestID))
        let page = try Fixtures.page(items: feed.activities.filter { $0.id != card.id }, nextBefore: nil)
        let changed = feed.refresh(with: page)
        #expect(changed)
        #expect(!feed.hasAnsweredRequests && !feed.activities.contains { $0.id == card.id })
    }

    @Test func theStoreWakesTheOpenScreenWhenACardIsMarkedAndWhenItIsPutBack() throws {
        let store = FeedStore()
        let ref = SessionRef(machineID: UUID(), sessionID: "s1")
        store.refresh(with: try Fixtures.page("everyActivityKind"), for: ref)
        let requestID = try #require(store.feed(for: ref).pendingRequests.first?.requestID)
        let woken = ChangeCounter()
        withObservationTracking { _ = store.box(for: ref).feed } onChange: { woken.bump() }
        store.markAnswered(requestID, for: ref)
        #expect(woken.value == 1 && !store.feed(for: ref).pendingRequests.contains { $0.requestID == requestID })
        withObservationTracking { _ = store.box(for: ref).feed } onChange: { woken.bump() }
        store.unmarkAnswered(requestID, for: ref)
        #expect(woken.value == 2 && store.feed(for: ref).pendingRequests.contains { $0.requestID == requestID })
    }

    @Test func theCardIsGoneWhileTheCallIsOnItsWayAndBackWhenTheMachineRefuses() async throws {
        let refusal = LocalHTTPResponse(
            status: "400 Bad Request", body: Data(#"{"error":{"code":"invalid_request","message":"no such request"}}"#.utf8)
        )
        try await DialogTests().withModel(answering: { _ in
            Thread.sleep(forTimeInterval: 0.4)
            return refusal
        }) { model, _, ref in
            model.feeds.refresh(with: try Fixtures.page("everyActivityKind"), for: ref)
            let before = model.feeds.feed(for: ref).pendingRequests
            let requestID = try #require(before.first?.requestID)
            let call = Task { await model.decide(.allow, requestID: requestID, in: ref) }
            try await Task.sleep(for: .milliseconds(100))
            #expect(!model.feeds.feed(for: ref).pendingRequests.contains { $0.requestID == requestID }, "gone before the answer arrived")
            #expect(await call.value == false)
            #expect(model.feeds.feed(for: ref).pendingRequests == before, "the refusal brings the card back")
        }
    }

    @Test func anAcceptedAnswerLeavesTheCardGoneUntilTheMachineSaysSo() async throws {
        try await DialogTests().withModel { model, _, ref in
            model.feeds.refresh(with: try Fixtures.page("everyActivityKind"), for: ref)
            let requestID = try #require(model.feeds.feed(for: ref).pendingRequests.first?.requestID)
            #expect(await model.decide(.allow, requestID: requestID, in: ref))
            #expect(!model.feeds.feed(for: ref).pendingRequests.contains { $0.requestID == requestID })
        }
    }
}

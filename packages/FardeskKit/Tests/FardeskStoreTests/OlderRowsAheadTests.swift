import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// The load the feed starts by itself (#180), against a real daemon with a chat of more than one page.
@MainActor
struct OlderRowsAheadTests {
    private static let prompts = 120

    @Test func theNextPageArrivesAndAFailedOneIsAskedOnceMoreBeforeItIsSaid() async throws {
        try await withReadyChat(SeedSession.editsSessionID) { model, ref, daemon in
            for index in 0..<Self.prompts { try daemon.appendUserPrompt("Prompt \(index)", toSession: ref.sessionID) }
            await model.openSession(ref)
            let first = model.feeds.feed(for: ref)
            try #require(first.canLoadMore)
            #expect(await model.loadOlderAhead(ref, after: 0))
            #expect(model.feeds.feed(for: ref).activities.count > first.activities.count)
            #expect(model.notices[.session(ref)] == nil)

            try #require(model.feeds.feed(for: ref).canLoadMore)
            await daemon.stopServer()
            let started = Date()
            #expect(await !model.loadOlderAhead(ref, after: 0))
            #expect(Date().timeIntervalSince(started) >= FeedEarlierLoad.retryDelay, "asked a second time")
            #expect(model.notices[.session(ref)]?.state == .failed)
            model.stop()
        }
    }
}

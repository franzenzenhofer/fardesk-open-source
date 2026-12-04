import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// A list row builds the cheap words, the chat screen the full presentation: they must always say the same.
struct RowWordsTests {
    @Test func theRowWordsAreExactlyWhatTheFullPresentationSaysForEverySession() throws {
        guard case .hello(_, let sessions) = try Fixtures.event("helloWithSessions") else { Issue.record("no hello"); return }
        try #require(sessions.count > 5)
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        for session in sessions {
            let words = RowWords(session: session, now: now)
            let full = SessionPresentation(session: session, now: now)
            #expect(words.statusLabel == full.statusLabel)
            #expect(words.subtitleParts == full.subtitleParts)
            #expect(words.relativeTime == full.relativeTime)
        }
    }
}

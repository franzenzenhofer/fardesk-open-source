import FardeskFixtures
import FardeskStore
import Foundation
import Testing

/// #382: the words of the store come from one place each.
struct StoreWordsTests {
    @Test func pluralSaysOneAndManyAndNone() {
        #expect([0, 1, 2].map { Plural.count($0, "job") } == ["0 jobs", "1 job", "2 jobs"])
        #expect([1, 3].map { Plural.noun($0, "copy", "copies") } == ["copy", "copies"])
        #expect(SessionPresentation.jobsRunning(1).hasSuffix("1 job running") && SessionPresentation.jobsRunning(2).hasSuffix("2 jobs running"))
    }

    @Test func aWaitAtTheComputerUsesTheCardWordsAndTheDetailDropsThem() throws {
        let session = try Fixtures.session("waitingPermission", overriding: [
            "waitingFor": "terminal", "summary": "\(CardWords.needsYouAtComputer): trust prompt",
        ])
        let shown = SessionPresentation(session: session, now: Date())
        #expect(shown.statusLabel == CardWords.needsYouAtComputer)
        #expect(shown.subtitleParts == [CardWords.needsYouAtComputer, "trust prompt"])
    }
}

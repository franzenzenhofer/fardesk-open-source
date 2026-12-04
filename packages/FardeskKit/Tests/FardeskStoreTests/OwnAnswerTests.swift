import FardeskModels
import FardeskStore
import Foundation
import Testing

/// The composer is where the owner types his own answer to an open question or plan (round 9, row 2).
struct OwnAnswerTests {
    private func activity(_ json: String) throws -> Activity {
        try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))
    }

    private func question(state: String) throws -> Activity {
        try activity("""
        {"kind":"question","id":"req-q1","ts":"2027-01-15T08:00:00.000Z","requestId":"q1","text":"Tea or coffee?","options":["Tea","Coffee"],"state":"\(state)"}
        """)
    }

    private func plan(choices: String) throws -> Activity {
        try activity("""
        {"kind":"permission","id":"req-p1","ts":"2027-01-15T08:00:00.000Z","requestId":"p1","tool":"ExitPlanMode","title":"Ready to code?",
         "summary":"Plan","cwd":"/work","destructive":false,"state":"pending","plan":"# Plan"\(choices)}
        """)
    }

    private func plainPermission() throws -> Activity {
        try activity("""
        {"kind":"permission","id":"req-p2","ts":"2027-01-15T08:00:00.000Z","requestId":"p2","tool":"Bash","title":"Allow command?",
         "summary":"ls","cwd":"/work","destructive":false,"state":"pending"}
        """)
    }

    @Test func anOpenQuestionTakesTheComposersTextAsItsOwnAnswer() throws {
        var feed = SessionFeed()
        feed.upsert(try question(state: "pending"))
        #expect(OwnAnswer.target(in: feed) == .question(requestID: "q1"))
        #expect(OwnAnswer.target(in: feed)?.placeholder == "Type your own answer...")
    }

    @Test func aQuestionHandedToTheComputerTakesItToo() throws {
        var feed = SessionFeed()
        feed.upsert(try question(state: "terminal"))
        #expect(OwnAnswer.target(in: feed) == .question(requestID: "q1"))
    }

    @Test func aPlanWithChoicesTakesTheTextAsFeedback() throws {
        var feed = SessionFeed()
        feed.upsert(try plan(choices: #","planChoices":["approve_bypass","revise"]"#))
        #expect(OwnAnswer.target(in: feed) == .plan(requestID: "p1"))
        #expect(OwnAnswer.target(in: feed)?.placeholder == "Tell Claude what to change...")
    }

    @Test func aPlainPermissionAndAPlanWithoutChoicesTakeNothing() throws {
        var feed = SessionFeed()
        feed.upsert(try plainPermission())
        feed.upsert(try plan(choices: ""))
        #expect(OwnAnswer.target(in: feed) == nil)
    }

    @Test func aFeedWithoutRequestsTakesNothing() {
        #expect(OwnAnswer.target(in: SessionFeed()) == nil)
    }
}

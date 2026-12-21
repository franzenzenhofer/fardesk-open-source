import FardeskModels
import FardeskStore
import Foundation
import Testing

/// The composer is where the owner types his own answer to an open question or plan (round 9, row 2).
struct OwnAnswerTests {
    private func activity(_ json: String) throws -> Activity {
        try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))
    }

    private func question(_ requestID: String = "q1", state: String = "pending") throws -> Activity {
        try activity("""
        {"kind":"question","id":"req-\(requestID)","ts":"2027-01-15T08:00:00.000Z","requestId":"\(requestID)","text":"Tea or coffee?","options":["Tea","Coffee"],"state":"\(state)"}
        """)
    }

    private func plan(_ requestID: String = "p1", choices: String = "") throws -> Activity {
        try activity("""
        {"kind":"permission","id":"req-\(requestID)","ts":"2027-01-15T08:00:00.000Z","requestId":"\(requestID)","tool":"ExitPlanMode","title":"Ready to code?",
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

    @Test func theChosenQuestionWinsOverAnEarlierOne() throws {
        var feed = SessionFeed()
        feed.upsert(try question("q1"))
        feed.upsert(try question("q2"))
        #expect(OwnAnswer.target(in: feed, chosenRequestID: "q2") == .question(requestID: "q2"))
        #expect(OwnAnswer.target(in: feed, chosenRequestID: "q1") == .question(requestID: "q1"))
    }

    @Test func theChosenPlanWinsOverAnEarlierQuestion() throws {
        var feed = SessionFeed()
        feed.upsert(try question("q1"))
        feed.upsert(try plan("p1", choices: #","planChoices":["approve_bypass","revise"]"#))
        #expect(OwnAnswer.target(in: feed, chosenRequestID: "p1") == .plan(requestID: "p1"))
    }

    @Test func aChosenRequestThatIsNotInTheFeedTakesNothing() throws {
        var feed = SessionFeed()
        feed.upsert(try question("q1"))
        #expect(OwnAnswer.target(in: feed, chosenRequestID: "q2") == nil)
        #expect(OwnAnswer.target(in: feed, chosenRequestID: "q1") == .question(requestID: "q1"))
    }

    @Test func theLabelNamesTheRequest() throws {
        var feed = SessionFeed()
        feed.upsert(try question("q1"))
        #expect(OwnAnswer.label(for: "q1", in: feed) == "Tea or coffee?")
        var planFeed = SessionFeed()
        planFeed.upsert(try plan("p1", choices: #","planChoices":["approve_bypass","revise"]"#))
        #expect(OwnAnswer.label(for: "p1", in: planFeed) == "Ready to code?")
        #expect(OwnAnswer.label(for: "gone", in: feed) == nil)
    }
}

import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// Ticket 249: an answered question showed twice, as "<question> (answered)" and "<question> (answered: <choice>)". The
/// daemon's request row (id "req-...", it knows the choice) came over the stream and stayed, and the transcript row of
/// the same tool call came after it. The request row names that call (`toolUseId`), the transcript row has its id: once
/// the transcript row is in the chat, the settled request row goes, and the row that stays shows the choice.
struct OneRowPerRequestTests {
    private func activity(_ json: String) throws -> Activity {
        try FardeskJSON.makeDecoder().decode(Activity.self, from: Data(json.utf8))
    }

    private func requestQuestion(_ state: String, answer: String? = nil, link: Bool = true) throws -> Activity {
        let answerField = answer.map { ",\"answer\":\"\($0)\"" } ?? ""
        let linkField = link ? ",\"toolUseId\":\"toolu_q\"" : ""
        return try activity("""
        {"kind":"question","id":"req-q1","ts":"2026-12-01T10:00:01.000Z","requestId":"q1","text":"Tea or coffee?",
         "options":["Tea","Coffee"],"state":"\(state)"\(answerField)\(linkField)}
        """)
    }

    private func transcriptQuestion(answer: String? = nil) throws -> Activity {
        let answerField = answer.map { ",\"answer\":\"\($0)\"" } ?? ""
        return try activity("""
        {"kind":"question","id":"toolu_q","ts":"2026-12-01T10:00:00.000Z","requestId":"toolu_q","text":"Tea or coffee?",
         "options":["Tea","Coffee"],"state":"answered"\(answerField)}
        """)
    }

    private func permission(_ state: String, tool: String = "Bash", plan: Bool = false, link: String? = "toolu_ls") throws -> Activity {
        let planField = plan ? ",\"plan\":\"# Plan\\nDo it.\"" : ""
        let linkField = link.map { ",\"toolUseId\":\"\($0)\"" } ?? ""
        return try activity("""
        {"kind":"permission","id":"req-p1","ts":"2026-12-01T10:00:01.000Z","requestId":"p1","tool":"\(tool)",
         "title":"Allow command?","summary":"ls","cwd":"/work","destructive":false,"state":"\(state)"\(planField)\(linkField)}
        """)
    }

    /// The transcript row alone, showing the choice.
    private func expectOneAnsweredRow(_ feed: SessionFeed, sourceLocation: SourceLocation = #_sourceLocation) {
        #expect(feed.rows.map(\.id) == ["toolu_q"], sourceLocation: sourceLocation)
        #expect(answerOf(feed.rows.first) == "Tea", sourceLocation: sourceLocation)
    }

    private func toolRow(_ id: String, tool: String = "Bash") throws -> Activity {
        try activity("""
        {"kind":"tool","id":"\(id)","ts":"2026-12-01T10:00:00.000Z","tool":"\(tool)","title":"Ran ls","status":"ok",
         "hasDetail":false,"durationMs":5}
        """)
    }

    private func answerOf(_ row: Activity?) -> String? {
        if case .question(let question)? = row { question.answer } else { nil }
    }

    @Test func theRequestRowThenTheTranscriptRowGiveOneRowWithTheChoice() throws {
        var feed = SessionFeed()
        feed.upsert(try requestQuestion("pending"))
        feed.upsert(try requestQuestion("answered", answer: "Tea"))
        feed.upsert(try transcriptQuestion())
        #expect(feed.rows.map(\.id) == ["toolu_q"], "one row per request")
        #expect(answerOf(feed.rows.first) == "Tea", "the row that stays shows the choice")
        #expect(feed.pendingRequests.isEmpty)
    }

    @Test func theTranscriptRowThenALateSettledRequestGiveOneRow() throws {
        var feed = SessionFeed()
        feed.upsert(try transcriptQuestion(answer: "Tea"))
        feed.upsert(try requestQuestion("answered", answer: "Tea"))
        expectOneAnsweredRow(feed)
    }

    @Test func theRequestRowLearnsItsToolCallAfterTheTranscriptRowCame() throws {
        var feed = SessionFeed()
        feed.upsert(try requestQuestion("answered", answer: "Tea", link: false))
        feed.upsert(try transcriptQuestion())
        feed.upsert(try requestQuestion("answered", answer: "Tea"))
        expectOneAnsweredRow(feed)
    }

    @Test func anAllowedPermissionLeavesOnlyTheToolRow() throws {
        var feed = SessionFeed()
        feed.upsert(try permission("pending"))
        feed.upsert(try permission("allowed"))
        feed.upsert(try toolRow("toolu_ls"))
        #expect(feed.rows.map(\.id) == ["toolu_ls"])
    }

    /// The plan row is the only one that shows the plan's text and the decision; the tool row of the call shows neither.
    @Test func anApprovedPlanKeepsItsPlanRow() throws {
        var feed = SessionFeed()
        feed.upsert(try toolRow("toolu_plan", tool: "ExitPlanMode"))
        feed.upsert(try permission("allowed", tool: "ExitPlanMode", plan: true, link: "toolu_plan"))
        #expect(Set(feed.rows.map(\.id)) == ["toolu_plan", "req-p1"])
    }

    @Test func aCachedFeedWithBothRowsShowsOne() throws {
        let snapshot = FeedSnapshot(activities: [try transcriptQuestion(), try requestQuestion("answered", answer: "Tea")], nextBefore: nil)
        let feed = SessionFeed(snapshot: snapshot)
        expectOneAnsweredRow(feed)
    }

    @Test func aSettledRequestWithoutItsTranscriptRowStays() throws {
        var feed = SessionFeed()
        feed.upsert(try permission("allowed"))
        feed.upsert(try toolRow("toolu_other"))
        #expect(feed.rows.map(\.id) == ["toolu_other", "req-p1"])
    }
}

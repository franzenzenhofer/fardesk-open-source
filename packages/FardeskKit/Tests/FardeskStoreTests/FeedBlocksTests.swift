import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

struct FeedBlocksTests {
    @Test func consecutiveToolRowsFoldIntoOneStepsTeaser() throws {
        let blocks = FeedBlock.group(try Fixtures.activities())
        let groups = blocks.compactMap { block -> FeedSteps? in
            if case .steps(_, let steps) = block { steps } else { nil }
        }
        #expect(groups.count == 1)
        #expect(groups[0].count == 4)
        #expect(groups[0].text.hasPrefix("4 steps \u{00B7} "))
        #expect(blocks.count == blocks.map(\.id).count)
    }

    @Test func oneStepShowsOnlyItsLine() throws {
        guard case .files(let files) = try Fixtures.activity("files") else { throw FixtureShapeError() }
        #expect(FeedSteps(count: 1, latest: FeedToolRow(files: files)).text == "Edited PaintEngine.swift")
    }

    @Test func fileRowsSplitVerbAndFile() throws {
        guard case .files(let files) = try Fixtures.activity("files") else { throw FixtureShapeError() }
        let row = FeedToolRow(files: files)
        #expect(row.verb == "Edited")
        #expect(row.detail == "PaintEngine.swift")
        #expect(row.opensDetail)
    }

    @Test func testRunsKeepTheirOutcomeAfterAMiddleDot() throws {
        guard case .tool(let ok) = try Fixtures.activity("toolOk") else { throw FixtureShapeError() }
        let row = FeedToolRow(tool: ok)
        #expect(row.verb == "Ran swift test \u{00B7} 31 passed")
        #expect(row.detail == nil)
        #expect(row.isSuccess)
    }

    @Test func runningRowsEndInEllipsis() throws {
        guard case .tool(let running) = try Fixtures.activity("toolRunning") else { throw FixtureShapeError() }
        let row = FeedToolRow(tool: running)
        #expect(row.verb == "Running swift test...")
        #expect(row.isRunning)
    }

    @Test func headerLineCarriesTheTone() throws {
        let working = SessionHeaderLine(session: try Fixtures.session("working"), machineName: "Mac", homeTag: nil)
        #expect(working.tone == .ok)
        #expect(working.statusLabel == "Working")
        #expect(working.leadText.hasPrefix("Mac \u{00B7} "))
        let waiting = SessionHeaderLine(session: try Fixtures.session("waitingPermission"), machineName: "Mac", homeTag: nil)
        #expect(waiting.tone == .needsYou)
        let idle = SessionHeaderLine(session: try Fixtures.session("idleResume"), machineName: "Mac", homeTag: nil)
        #expect(idle.tone == .ready)
    }

    /// The owner's phone at 320 pt: "Needs you at the computer" ran under Back and Actions, cut at both ends. Where the
    /// full words do not fit, the header says the state alone, in a word or two that fit at 320 pt.
    @Test func theHeaderHasShortStatusWordsForANarrowBar() throws {
        let cases: [(String, [String: any Sendable], String, String)] = [
            ("waitingTerminal", [:], "Needs you at the computer", "Needs you"),
            ("waitingPermission", [:], "Needs your approval", "Needs you"),
            ("waitingQuestion", [:], "Needs your answer", "Needs you"),
            ("waitingPermission", ["waitingFor": NSNull()], "Needs you", "Needs you"),
            ("working", [:], "Working", "Working"),
            ("idleResume", [:], "Your turn", "Your turn"),
            ("idleBackground", [:], SessionPresentation.jobsRunning(2), "Your turn"),
            ("endedWhileWorking", [:], "Stopped while working", "Stopped"),
            ("endedWhileWaiting", [:], "Stopped while waiting for you", "Stopped"),
        ]
        for (name, overrides, full, short) in cases {
            let session = try Fixtures.session(name, overriding: overrides)
            let line = SessionHeaderLine(session: session, machineName: "Mac", homeTag: nil)
            #expect(line.statusLabel == full, "\(name)")
            #expect(line.shortStatusLabel == short, "\(name)")
            #expect(line.shortStatusLabel.count <= 9 && line.shortStatusLabel.count <= line.statusLabel.count)
        }
    }

    /// #342: a working chat the daemon marks stalled said "No progress for 7 min" on the list but "Working" in the chat
    /// header and the Live Activity. Every place says the same now.
    @Test func aStalledChatSaysTheSameOnTheListInTheHeaderAndInTheLiveActivity() throws {
        let since = Date.now.addingTimeInterval(-(7 * 60 + 5))
        let format = ISO8601DateFormatter()
        format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let stalled = try Fixtures.session("working", overriding: ["stalledSince": format.string(from: since)])
        let words = StallWords.state(minutes: 7)

        #expect(SessionRowModel(session: stalled, now: .now).preview.hasPrefix(words), "the list row")
        #expect(SessionPresentation(session: stalled, now: .now).statusLabel == words)
        let header = SessionHeaderLine(session: stalled, machineName: "Mac", homeTag: nil)
        #expect(header.statusLabel == words, "the chat header")
        #expect(header.shortStatusLabel == "Stalled" && header.shortStatusLabel.count <= 9, "and its narrow form")
        #expect(LiveActivityContent(session: stalled, machineName: "Mac", lastToolTitle: nil).statusLabel == words, "the Live Activity")
    }
}

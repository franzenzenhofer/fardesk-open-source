import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Round 12 row 1.1: the arithmetic behind the chat's numbers (hitch meter, the moments of the feed, the report gate).
struct HitchMeterTests {
    private static let frame = 1.0 / 60

    /// `count` frames at 60 Hz from `start`, each on time.
    private func steady(_ meter: inout HitchMeter, from start: Double, count: Int) {
        for index in 0..<count { meter.frame(at: start + Double(index) * Self.frame, expected: Self.frame) }
    }

    private func finish(_ meter: inout HitchMeter) throws -> HitchMeter.Summary {
        let summary = meter.finish()
        return try #require(summary)
    }

    @Test func framesOnTimeHaveNoHitch() throws {
        var meter = HitchMeter()
        steady(&meter, from: 10, count: 61)
        let summary = try finish(&meter)
        #expect(summary.frames == 60)
        #expect(abs(summary.scrollSeconds - 1) < 0.0001)
        #expect(summary.hitchMs == 0)
        #expect(abs(summary.worstFrameMs - 1000 / 60) < 0.01)
        #expect(summary.hitchMsPerSecond == 0)
    }

    @Test func aFrameThatCameTwoRefreshesLateCountsItsLateness() throws {
        var meter = HitchMeter()
        meter.frame(at: 0, expected: Self.frame)
        meter.frame(at: Self.frame, expected: Self.frame)
        // The next frame took three refreshes: two of them were late.
        meter.frame(at: 4 * Self.frame, expected: Self.frame)
        meter.frame(at: 5 * Self.frame, expected: Self.frame)
        let summary = try finish(&meter)
        #expect(abs(summary.hitchMs - 2000 / 60) < 0.01)
        #expect(abs(summary.worstFrameMs - 3000 / 60) < 0.01)
        #expect(summary.frames == 3)
        #expect(abs(summary.hitchMsPerSecond - (2000 / 60) / (5 * Self.frame)) < 0.01)
    }

    @Test func clockNoiseIsNoHitch() throws {
        var meter = HitchMeter()
        meter.frame(at: 0, expected: Self.frame)
        meter.frame(at: Self.frame + 0.0008, expected: Self.frame)
        let summary = try finish(&meter)
        #expect(summary.hitchMs == 0)
    }

    @Test func aMeterWithoutTwoFramesHasNothingToSayAndFinishResetsIt() throws {
        var meter = HitchMeter()
        #expect(!meter.isRunning)
        #expect(meter.finish() == nil)
        meter.frame(at: 3, expected: Self.frame)
        #expect(meter.isRunning)
        #expect(meter.finish() == nil)
        #expect(!meter.isRunning)
        steady(&meter, from: 100, count: 3)
        let fresh = try finish(&meter)
        #expect(fresh.frames == 2, "nothing of the earlier frames is left")
    }

    @Test func theEventLineCarriesSecondsHitchRatioWorstAndFrames() {
        let summary = HitchMeter.Summary(scrollSeconds: 2, hitchMs: 50, worstFrameMs: 66.6, frames: 120)
        #expect(summary.eventText == "scroll: 2.00 s, hitch 50 ms (25.0 ms/s), worst frame 67 ms, 120 frames")
        #expect(HitchMeter.Summary(scrollSeconds: 0, hitchMs: 5, worstFrameMs: 5, frames: 1).hitchMsPerSecond == 0)
    }

    @Test func totalsAddEveryScrollAndKeepTheWorstFrame() {
        var totals = HitchTotals()
        #expect(totals.hitchMsPerSecond == 0)
        totals.add(HitchMeter.Summary(scrollSeconds: 1, hitchMs: 10, worstFrameMs: 33, frames: 60))
        totals.add(HitchMeter.Summary(scrollSeconds: 3, hitchMs: 30, worstFrameMs: 17, frames: 180))
        #expect(totals.scrolls == 2)
        #expect(totals.scrollSeconds == 4)
        #expect(totals.hitchMs == 40)
        #expect(totals.worstFrameMs == 33)
        #expect(totals.frames == 240)
        #expect(totals.hitchMsPerSecond == 10)
    }
}

struct FeedFrameMarksTests {
    private let start = Date(timeIntervalSince1970: 5_000)

    private func viewport(content: Double, bottom: Double) -> FeedPinning.Viewport {
        FeedPinning.Viewport(offset: bottom - 600, visibleBottom: bottom, contentHeight: content, containerHeight: 600)
    }

    @Test func theRowsAreDrawnInTheFirstLayoutWithContentAndOnlyThen() {
        var marks = FeedFrameMarks()
        let empty = viewport(content: 0, bottom: 600)
        #expect(marks.measured(from: empty, to: empty, at: start).isEmpty)
        let rows = viewport(content: 4000, bottom: 4000)
        #expect(marks.measured(from: empty, to: rows, at: start) == [.rowsDrawn])
        #expect(marks.measured(from: rows, to: viewport(content: 4100, bottom: 4100), at: start).isEmpty)
    }

    @Test func theBubbleIsOnScreenWhenTheFeedGrewAndItsEndIsInSight() {
        var marks = FeedFrameMarks()
        let before = viewport(content: 4000, bottom: 4000)
        _ = marks.measured(from: before, to: before, at: start)
        marks.sent(at: start)
        // A move without growth says nothing yet.
        #expect(marks.measured(from: before, to: viewport(content: 4000, bottom: 3000), at: start).isEmpty)
        // The feed grew, but the end is not in sight yet (the scroll to it comes in the next layout).
        let grown = viewport(content: 4080, bottom: 4000)
        #expect(marks.measured(from: before, to: grown, at: start).isEmpty)
        let atEnd = viewport(content: 4080, bottom: 4080)
        #expect(marks.measured(from: grown, to: atEnd, at: start.addingTimeInterval(0.05)) == [.bubbleOnScreen])
        #expect(marks.measured(from: atEnd, to: viewport(content: 4200, bottom: 4200), at: start).isEmpty, "once per send")
    }

    @Test func aSendWithoutABubbleIsDroppedAfterTheWait() {
        var marks = FeedFrameMarks()
        let before = viewport(content: 4000, bottom: 4000)
        _ = marks.measured(from: before, to: before, at: start)
        marks.sent(at: start)
        let late = start.addingTimeInterval(FeedFrameMarks.bubbleWait + 0.1)
        let grown = viewport(content: 4100, bottom: 4100)
        #expect(marks.measured(from: before, to: grown, at: late).isEmpty)
        #expect(marks.measured(from: grown, to: viewport(content: 4200, bottom: 4200), at: late).isEmpty)
    }

    @Test func aChatOpenedByASendDrawsItsRowsAndItsBubbleInOneLayout() {
        var marks = FeedFrameMarks()
        marks.sent(at: start)
        let empty = viewport(content: 0, bottom: 600)
        #expect(marks.measured(from: empty, to: viewport(content: 300, bottom: 600), at: start) == [.rowsDrawn, .bubbleOnScreen])
    }
}

struct WorstOfReportTests {
    private let start = Date(timeIntervalSince1970: 9_000)

    @Test func theFirstIsReportedAtOnceThenTheWorstAtMostOncePerGap() {
        var gate = WorstOfReport()
        #expect(gate.add(0.020, at: start) == .init(worst: 0.020, count: 1))
        #expect(gate.add(0.050, at: start.addingTimeInterval(1)) == nil)
        #expect(gate.add(0.030, at: start.addingTimeInterval(2)) == nil)
        let due = start.addingTimeInterval(WorstOfReport.gap + 0.5)
        #expect(gate.add(0.010, at: due) == .init(worst: 0.050, count: 3))
        #expect(gate.flush() == nil, "nothing held after a report")
    }

    @Test func whatIsHeldIsFlushedWhenTheChatCloses() {
        var gate = WorstOfReport()
        _ = gate.add(0.020, at: start)
        _ = gate.add(0.070, at: start.addingTimeInterval(1))
        #expect(gate.flush() == .init(worst: 0.070, count: 1))
        #expect(gate.flush() == nil)
    }
}

@MainActor
struct ChatMeasureModelTests {
    @Test func theMemoryFootprintIsReadFromTheKernel() throws {
        let megabytes = try #require(MemoryFootprint.megabytes())
        #expect(megabytes > 1 && megabytes < 100_000)
    }

    @Test func signpostsBeginAndEndWithNobodyRecording() {
        for interval in ChatSignposts.Interval.allCases {
            ChatSignposts.begin(interval)
            ChatSignposts.beginUnlessRunning(interval)
            ChatSignposts.end(interval)
            ChatSignposts.end(interval)
        }
        #expect(ChatSignposts.category == "chat")
    }

    /// The demo's "your turn" chat, the one `-FardeskLongChat` makes long.
    private func longChat(_ model: AppModel) throws -> SessionRef {
        for machine in model.state.machines {
            if let found = machine.sessions.first(where: { $0.id.hasPrefix("2222") }) {
                return SessionRef(machineID: machine.id, sessionID: found.id)
            }
        }
        throw ChatMeasureError.noLongChat
    }

    @Test func theFirstPageHoldsFiftyRowsUnlessTheDemoAsksForMore() async throws {
        for (pageRows, expected) in [(AppModelConfiguration.defaultFirstPageRows, 50), (500, 306)] {
            let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20), longChatRows: 300), firstPageRows: pageRows)
            defer { model.endDemo() }
            await model.start()
            let ref = try longChat(model)
            await model.openSession(ref)
            #expect(model.feeds.feed(for: ref).activities.count == expected)
        }
    }

    @Test func aStreamedRowIsTimedOnlyWhileItsChatIsOnScreen() async throws {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        defer { model.endDemo() }
        await model.start()
        let ref = try longChat(model)
        await model.openSession(ref)
        let box = model.feeds.box(for: ref)
        let rows = box.feed.activities.count
        let revision = box.revision
        #expect(box.takeStreamed(drawnAt: Date()) == nil)
        box.noteStreamed(at: Date())
        #expect(box.takeStreamed(drawnAt: Date()) == nil, "no screen, no measurement")
        box.isOnScreen = true
        #expect(await model.submit(OutgoingMessage(text: "time me"), to: ref) == .sent)
        try await eventually("the sent row in the feed", timeout: .seconds(5)) { box.feed.activities.count != rows }
        #expect(box.revision > revision)
        #expect(box.waitsForDraw)
        let waited = try #require(box.takeStreamed(drawnAt: Date().addingTimeInterval(0.1)))
        #expect(waited >= 0.1 && waited < 6)
        #expect(box.takeStreamed(drawnAt: Date()) == nil, "once per drawn frame")
        box.noteStreamed(at: Date())
        box.isOnScreen = false
        #expect(box.takeStreamed(drawnAt: Date()) == nil, "a screen that left drops what it held")
    }
}

private enum ChatMeasureError: Error { case noLongChat }

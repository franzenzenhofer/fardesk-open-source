import FardeskFixtures
import FardeskModels
import Foundation
@testable import FardeskStore
import Testing

struct WorkingLineTests {
    private let own = FeedBlock.user(id: "own", text: "talk to me", files: [], sentAt: .distantPast)
    private let answer = FeedBlock.assistant(id: "answer", text: "On it.")
    private let long = WorkingLine.quietSeconds

    @Test func aWorkingChatShowsDotsAtOnceAndNoWords() {
        #expect(WorkingLine.sign(status: .working, lastBlock: own, hasPending: false, quietFor: 0) == .dots)
        #expect(WorkingLine.sign(status: .working, lastBlock: answer, hasPending: false, quietFor: 0) == .dots, "more is coming after an answer too")
        #expect(WorkingLine.sign(status: .working, lastBlock: own, hasPending: true, quietFor: long - 1) == .dots)
        #expect(WorkingLine.sign(status: .working, lastBlock: nil, hasPending: false, quietFor: 0) == .dots)
    }

    @Test func afterALongQuietTheWordsNeverContradictTheCheckMarks() {
        // Two blue checks (the message is a row of the chat): the words say read, never "will be read".
        #expect(WorkingLine.sign(status: .working, lastBlock: own, hasPending: false, quietFor: long) == .words(WorkingLine.readAndWorking))
        // Still in the outbox (grey or one blue check): the words say it is next, never "read".
        #expect(WorkingLine.sign(status: .working, lastBlock: answer, hasPending: true, quietFor: long) == .words(WorkingLine.notReadYet))
        #expect(WorkingLine.sign(status: .working, lastBlock: own, hasPending: true, quietFor: long) == .words(WorkingLine.notReadYet))
        #expect(WorkingLine.sign(status: .working, lastBlock: answer, hasPending: false, quietFor: long) == .dots, "nothing of the owner's to speak about")
    }

    private func steps(count: Int, latest: String) throws -> FeedBlock {
        guard case .tool(let tool) = try Fixtures.activity(latest) else { throw FixtureShapeError() }
        return .steps(id: "step", steps: FeedSteps(count: count, latest: FeedToolRow(tool: tool)))
    }

    @Test func aRunningStepIsItsOwnSignOfLife() throws {
        let step = try steps(count: 1, latest: "toolRunning")
        #expect(WorkingLine.sign(status: .working, lastBlock: step, hasPending: false, quietFor: 0) == nil)
        #expect(WorkingLine.sign(status: .working, lastBlock: step, hasPending: false, quietFor: long) == nil)
    }

    /// The wish left from #170: a message that waits behind a running step sees the step's name beside the dots, and
    /// after a long quiet that it is next. Only the step that runs now is named, never a finished one.
    @Test func aMessageWaitingBehindARunningStepSeesItsName() throws {
        let running = try steps(count: 7, latest: "toolRunning")
        let finished = try steps(count: 7, latest: "toolOk")
        let name = "Running swift test..."
        let table: [(FeedBlock?, Bool, TimeInterval, WorkingLine.Sign?)] = [
            (running, true, 0, .step(name, then: nil)),
            (running, true, long - 1, .step(name, then: nil)),
            (running, true, long, .step(name, then: WorkingLine.messageIsNext)),
            (running, false, 0, nil),
            (finished, true, 0, .dots),
            (finished, true, long, .words(WorkingLine.notReadYet)),
            (finished, false, long, .dots),
            (own, true, 0, .dots),
            (nil, true, long, .words(WorkingLine.notReadYet)),
        ]
        for (index, (last, pending, quiet, expected)) in table.enumerated() {
            #expect(WorkingLine.sign(status: .working, lastBlock: last, hasPending: pending, quietFor: quiet) == expected, "row \(index)")
        }
        #expect(WorkingLine.runningStep(running) == name, "the newest step alone, without the count")
        #expect(WorkingLine.runningStep(finished) == nil)
        #expect(WorkingLine.runningStep(own) == nil)
        #expect(WorkingLine.runningStep(nil) == nil)
    }

    /// Ticket 248: an own message below a running step (in the chat, or on its way) leaves the steps row with its count
    /// alone, so the dots name the step; a step that is the chat's last row is the only sign; between two steps the dots
    /// alone; an ended turn none.
    @Test func oneSignOfWorkAndTheStepsWordsOnce() throws {
        let running = try steps(count: 3, latest: "toolRunning")
        let finished = try steps(count: 3, latest: "toolOk")
        let name = "Running swift test..."
        let table: [(String, SessionStatus, FeedBlock?, Bool, String?, TimeInterval, WorkingLine.Sign?)] = [
            ("the step is the last row: the row is the sign", .working, running, false, nil, 0, nil),
            ("a message on its way below the step", .working, running, true, name, 0, .step(name, then: nil)),
            ("an own row below the step", .working, own, false, name, 0, .step(name, then: nil)),
            ("an own row below the step, long quiet", .working, own, false, name, long, .step(name, then: WorkingLine.readAndWorking)),
            ("an own row and one on its way, long quiet", .working, own, true, name, long, .step(name, then: WorkingLine.messageIsNext)),
            ("between two steps: dots alone", .working, finished, false, nil, 0, .dots),
            ("between two steps, long quiet, nothing of the owner's", .working, finished, false, nil, long, .dots),
            ("the turn ended", .idle, own, false, name, 0, nil),
        ]
        for (why, status, last, pending, above, quiet, expected) in table {
            let sign = WorkingLine.sign(status: status, lastBlock: last, hasPending: pending, quietFor: quiet, stepAbove: above)
            #expect(sign == expected, "\(why)")
        }
    }

    @Test func aScreenReaderHearsWhatTheLineShows() {
        #expect(WorkingLine.spoken(.dots) == SessionPresentation.working)
        #expect(WorkingLine.spoken(.words(WorkingLine.readAndWorking)) == WorkingLine.readAndWorking)
        #expect(WorkingLine.spoken(.step("Reading a.swift...", then: nil)) == "Reading a.swift...")
        #expect(WorkingLine.spoken(.step("Reading a.swift...", then: WorkingLine.messageIsNext)) == "Reading a.swift... Your message is next.")
    }

    @Test func aChatThatDoesNotWorkShowsNoSign() {
        for status in [SessionStatus.idle, .waiting, .ended, .unknown] {
            #expect(WorkingLine.sign(status: status, lastBlock: own, hasPending: true, quietFor: long) == nil, "\(status)")
        }
    }

    /// Ticket 556: a quiet working chat offers Fix it on the working line, unless a recovery action is already on the
    /// screen. The attention card (a stall) and a repair that runs or just finished (the chat's `ChatRepairRow`) are
    /// reused, never duplicated: every quiet chat keeps exactly one reachable action.
    @Test func fixItIsOfferedAfterAQuietUnlessACardOrRepairAlreadyShowsIt() {
        // Before the quiet threshold no offer, healthy or blocked alike.
        #expect(!WorkingLine.offersFixIt(quietFor: 0, attentionOffersFixIt: false, repairShown: false))
        #expect(!WorkingLine.offersFixIt(quietFor: long - 1, attentionOffersFixIt: false, repairShown: false))
        // A quiet working chat (words or a long-running step's name) offers it.
        #expect(WorkingLine.offersFixIt(quietFor: long, attentionOffersFixIt: false, repairShown: false))
        #expect(WorkingLine.offersFixIt(quietFor: long + 60, attentionOffersFixIt: false, repairShown: false))
        // The attention card already shows Fix it: reused, no second action.
        #expect(!WorkingLine.offersFixIt(quietFor: long, attentionOffersFixIt: true, repairShown: false))
        // A repair of the chat runs (ChatRepairRow shows it): reused, no second action.
        #expect(!WorkingLine.offersFixIt(quietFor: long, attentionOffersFixIt: false, repairShown: true))
    }
}

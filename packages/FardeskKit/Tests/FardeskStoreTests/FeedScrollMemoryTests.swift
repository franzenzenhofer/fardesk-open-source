@testable import FardeskStore
import Foundation
import Testing

/// The feed's memory of its place: the row being read is taken right before a render lands and written back after
/// every layout of it, while the feed does not follow its end.
@MainActor
struct FeedScrollMemoryTests {
    private typealias A = FeedAnchorFixtures
    private typealias F = FeedRowFixtures
    private let landed = Date(timeIntervalSince1970: 1_000)

    /// Reading a1 to a4 further up (screen 200 to 500 of the content), the base rows laid out.
    private func reading(follows: Bool = false, frames: Bool = true) -> FeedScrollMemory {
        let memory = FeedScrollMemory()
        memory.follows = follows
        memory.measured(A.screen(top: 200, bottom: 500))
        if frames {
            for (id, frame) in A.frames(of: A.base) { memory.rowLaidOut(id, at: frame) }
        }
        return memory
    }

    private func layOut(_ render: FeedRender, in memory: FeedScrollMemory, heights: [String: Double] = [:]) {
        for (id, frame) in A.frames(of: render, heights: heights) { memory.rowLaidOut(id, at: frame) }
    }

    @Test func olderRowsAboveKeepTheRowBeingRead() {
        let memory = reading()
        let older = A.render(F.blocks(3, from: 90) + F.blocks(6), load: .older, over: A.base)
        memory.willLand(older, over: A.base, now: landed)
        #expect(memory.anchorID == "a1" && memory.target(now: landed) == nil, "nothing to write before the new layout")
        #expect(memory.rowLaidOut("u90", at: RowFrame(top: 16, bottom: 116)) == false)
        layOut(older, in: memory)
        #expect(memory.rowLaidOut("a1", at: RowFrame(top: 480, bottom: 580)), "the row being read moved: answered at once")
        #expect(memory.target(now: landed) == 548)
        memory.measured(A.screen(top: 548, bottom: 848))
        #expect(memory.target(now: landed.addingTimeInterval(0.1)) == nil, "in place: no write")
        // The rows settle in a second layout (the mark above the old first row): answered too.
        layOut(older, in: memory, heights: ["s92": 130])
        #expect(memory.target(now: landed.addingTimeInterval(0.2)) == 578)
    }

    /// A render that lands before the write of the one before it took effect keeps the same row and its place.
    @Test func aRenderLandingMeanwhileKeepsTheSameRow() {
        let memory = reading()
        let older = A.render(F.blocks(3, from: 90) + F.blocks(6), load: .older, over: A.base)
        memory.willLand(older, over: A.base, now: landed)
        layOut(older, in: memory)
        let streamed = A.render(F.blocks(3, from: 90) + F.blocks(7), over: older)
        memory.willLand(streamed, over: older, now: landed.addingTimeInterval(0.05))
        #expect(memory.anchorID == "a1" && memory.target(now: landed.addingTimeInterval(0.05)) == 548)
        // The hold counts from the newest landing.
        #expect(memory.target(now: landed.addingTimeInterval(1.0)) == 548)
    }

    @Test func theHoldEndsAfterItsTimeOnAFingerAndWhenFollowing() {
        let older = A.render(F.blocks(3, from: 90) + F.blocks(6), load: .older, over: A.base)
        let ends: [(String, (FeedScrollMemory) -> Date)] = [
            ("its time", { _ in self.landed.addingTimeInterval(FeedPinning.placeHold + 0.1) }),
            ("a finger", { $0.scrolling = true; return self.landed }),
            ("following the end", { $0.follows = true; return self.landed }),
        ]
        for (name, end) in ends {
            let memory = reading()
            memory.willLand(older, over: A.base, now: landed)
            layOut(older, in: memory)
            #expect(memory.target(now: end(memory)) == nil, "\(name)")
            #expect(memory.anchorID == nil, "\(name)")
        }
    }

    @Test func nothingIsHeldWhileFollowingOrForALoadThatGoesSomewhere() {
        let older = A.render(F.blocks(3, from: 90) + F.blocks(6), load: .older, over: A.base)
        let following = reading(follows: true)
        following.willLand(older, over: A.base, now: landed)
        #expect(following.anchorID == nil)
        let sent = reading()
        sent.willLand(A.render(F.blocks(7), load: .send, over: A.base), over: A.base, now: landed)
        #expect(sent.anchorID == nil)
        let first = reading()
        first.willLand(older, over: nil, now: landed)
        #expect(first.anchorID == nil, "the first render of a feed has no layout before it")
    }

    /// No row to hold: older rows keep the distance from the end, as before; anything else moves nothing.
    @Test func withoutARowOlderRowsKeepTheDistanceFromTheEnd() {
        let memory = reading(frames: false)
        memory.measured(A.screen(top: 200, bottom: 500, content: 1000))
        memory.willLand(A.render(F.blocks(3, from: 90) + F.blocks(6), load: .older, over: A.base), over: A.base, now: landed)
        #expect(memory.anchorID == nil)
        memory.measured(A.screen(top: 200, bottom: 500, content: 1400))
        #expect(memory.target(now: landed) == 600)
        let streamed = reading(frames: false)
        streamed.willLand(A.render(F.blocks(7), over: A.base), over: A.base, now: landed)
        streamed.measured(A.screen(top: 200, bottom: 500, content: 2116))
        #expect(streamed.target(now: landed) == nil, "a row at the end moves nothing")
    }

    /// A lazy row pushed off the screen leaves the layout: the distance from the end holds the place until the row is
    /// laid out again, then its frame does.
    @Test func aRowThatLeftTheLayoutFallsBackToTheDistanceFromTheEnd() {
        let memory = reading()
        memory.willLand(A.render(F.blocks(3, from: 90) + F.blocks(6), load: .older, over: A.base), over: A.base, now: landed)
        memory.rowLaidOut("a1", at: nil)
        memory.measured(A.screen(top: 200, bottom: 500, content: 2348))
        #expect(memory.target(now: landed) == 548)
        memory.rowLaidOut("a1", at: RowFrame(top: 500, bottom: 600))
        #expect(memory.target(now: landed) == 568)
    }

    /// Under the owner's scroll no place is taken (a fixed screen top written after every measurement would pull
    /// against the finger); at rest it is.
    @Test func noPlaceIsTakenWhileTheOwnerScrolls() {
        let older = A.render(F.blocks(3, from: 90) + F.blocks(6), load: .older, over: A.base)
        let memory = reading()
        memory.scrolling = true
        memory.willLand(older, over: A.base, now: landed)
        layOut(older, in: memory)
        #expect(memory.anchorID == nil && memory.target(now: landed) == nil, "the finger decides")
        let resting = reading()
        resting.scrolling = true
        resting.scrolling = false
        resting.willLand(older, over: A.base, now: landed)
        layOut(older, in: resting)
        #expect(resting.anchorID == "a1" && resting.target(now: landed) == 548)
    }

    /// The row is taken when the rows land, not when their load started: the owner scrolled on meanwhile (from 200 to
    /// 316), so the row at the top of the screen where he stopped is kept (s2, not a1).
    @Test func theRowIsTakenWhereTheOwnerStoppedNotWhereTheLoadStarted() {
        let memory = reading()
        memory.scrolling = true
        memory.measured(A.screen(top: 316, bottom: 616))
        memory.scrolling = false
        let older = A.render(F.blocks(3, from: 90) + F.blocks(6), load: .older, over: A.base)
        memory.willLand(older, over: A.base, now: landed)
        layOut(older, in: memory)
        #expect(memory.anchorID == "s2")
        #expect(memory.target(now: landed) == 664, "s2 moved down by three rows (348 pt) and the screen with it")
    }

    /// Two pages of older rows one after the other, the owner scrolling up between them: each keeps the row at the top
    /// of the screen where it landed.
    @Test func twoLoadsInARowEachKeepTheRowBeingRead() {
        let memory = reading()
        let first = A.render(F.blocks(3, from: 90) + F.blocks(6), load: .older, over: A.base)
        memory.willLand(first, over: A.base, now: landed)
        layOut(first, in: memory)
        #expect(memory.anchorID == "a1" && memory.target(now: landed) == 548)
        memory.measured(A.screen(top: 548, bottom: 848))
        // The owner scrolls up to the new top; the next page lands at its rest.
        memory.scrolling = true
        #expect(memory.anchorID == nil)
        memory.measured(A.screen(top: 0, bottom: 300))
        memory.scrolling = false
        let second = A.render(F.blocks(3, from: 80) + F.blocks(3, from: 90) + F.blocks(6), load: .older, over: first)
        let later = landed.addingTimeInterval(3)
        memory.willLand(second, over: first, now: later)
        #expect(memory.anchorID == "u90", "the first row on screen: the top of the first page")
        layOut(second, in: memory)
        #expect(memory.target(now: later) == 348, "u90 moved down by three rows")
        memory.measured(A.screen(top: 348, bottom: 648))
        #expect(memory.target(now: later) == nil)
    }

    /// The row being read was removed by the next render: a new row is taken.
    @Test func aRemovedAnchorIsTakenAgain() {
        let memory = reading()
        let grown = A.render(A.changing("a1", in: F.blocks(6)), over: A.base)
        memory.willLand(grown, over: A.base, now: landed)
        #expect(memory.anchorID == "a4")
        let without = A.render(A.changing("a1", in: F.blocks(6)).filter { $0.id != "a4" }, over: grown)
        memory.willLand(without, over: grown, now: landed.addingTimeInterval(0.1))
        #expect(memory.anchorID == "u3")
    }
}

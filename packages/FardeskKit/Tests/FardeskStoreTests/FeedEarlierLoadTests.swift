@testable import FardeskStore
import Foundation
import Testing

/// Round 12 row 2.8 (#180): older rows load by themselves a few screens before the owner reaches them, one load at a
/// time, paced, and never in a loop.
struct FeedEarlierLoadTests {
    private let now = Date(timeIntervalSinceReferenceDate: 1000)

    private func viewport(offset: Double, content: Double = 6000, container: Double = 500) -> FeedPinning.Viewport {
        FeedPinning.Viewport(offset: offset, visibleBottom: offset + container, contentHeight: content, containerHeight: container)
    }

    @Test func theEdgeIsNearFromThreeScreensAhead() {
        #expect(FeedEarlierLoad.isNearLoadedEdge(viewport(offset: 1500)), "three screens above are left")
        #expect(FeedEarlierLoad.isNearLoadedEdge(viewport(offset: 0)))
        #expect(FeedEarlierLoad.isNearLoadedEdge(viewport(offset: -40)), "pulled past the top")
        #expect(!FeedEarlierLoad.isNearLoadedEdge(viewport(offset: 1501)))
    }

    @Test func aShortHistoryOpenedAtItsEndNeverCounts() {
        #expect(!FeedEarlierLoad.isNearLoadedEdge(viewport(offset: 0, content: 420)))
        #expect(!FeedEarlierLoad.isNearLoadedEdge(viewport(offset: 0, content: 500)))
    }

    @Test func oneLoadRunsAtATime() {
        var load = FeedEarlierLoad()
        #expect(may(load))
        #expect(!load.mayStart(canLoadMore: false, follows: false, nearEdge: true), "the start of the chat is there")
        #expect(!load.mayStart(canLoadMore: true, follows: true, nearEdge: true), "a feed that follows its end")
        #expect(!load.mayStart(canLoadMore: true, follows: false, nearEdge: false))
        load.begin(at: now)
        #expect(load.isLoading && !may(load))
    }

    @Test func startsAreTwoSecondsApart() {
        var load = FeedEarlierLoad()
        #expect(load.begin(at: now) == 0)
        load.ended(arrived: true)
        #expect(load.begin(at: now.addingTimeInterval(0.5)) == 1.5)
        load.ended(arrived: true)
        #expect(load.begin(at: now.addingTimeInterval(9)) == 0)
    }

    @Test func nothingStartsByItselfAfterALoadThatBroughtNothingUntilOneDid() {
        var load = FeedEarlierLoad()
        load.begin(at: now)
        load.ended(arrived: false)
        #expect(!load.isLoading && !may(load), "the button is the way to try again")
        load.begin(at: now)
        load.ended(arrived: true)
        #expect(may(load))
    }

    /// Older rows that land while the feed follows its end (a tap on the button there) hold no place: following keeps
    /// the end in sight.
    @Test @MainActor func aLoadWhileFollowingTheEndHoldsNoPlace() {
        let memory = FeedScrollMemory()
        memory.measured(viewport(offset: 0))
        let older = FeedAnchorFixtures.render(FeedRowFixtures.blocks(3, from: 90) + FeedRowFixtures.blocks(6), load: .older, over: FeedAnchorFixtures.base)
        memory.willLand(older, over: FeedAnchorFixtures.base)
        #expect(memory.anchorID == nil && memory.target() == nil)
    }

    private func may(_ load: FeedEarlierLoad) -> Bool {
        load.mayStart(canLoadMore: true, follows: false, nearEdge: true)
    }
}

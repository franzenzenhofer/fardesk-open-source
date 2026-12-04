@testable import FardeskStore
import Foundation
import Testing

/// Round 12 row 2.8 (first half): older rows load by themselves when the owner's scroll rests with "Load earlier" in
/// sight, and never in a loop.
struct FeedEarlierLoadTests {
    private func viewport(offset: Double, content: Double = 6000, container: Double = 500) -> FeedPinning.Viewport {
        FeedPinning.Viewport(offset: offset, visibleBottom: offset + container, contentHeight: content, containerHeight: container)
    }

    @Test func theButtonIsInSightOnlyAtTheTopOfAFeedThatScrolls() {
        #expect(FeedEarlierLoad.buttonInSight(viewport(offset: 0)))
        #expect(FeedEarlierLoad.buttonInSight(viewport(offset: -40)), "pulled past the top")
        #expect(FeedEarlierLoad.buttonInSight(viewport(offset: FeedMetrics.feedPadding + 22)), "half of it shows")
        #expect(!FeedEarlierLoad.buttonInSight(viewport(offset: FeedMetrics.feedPadding + 23)))
        #expect(!FeedEarlierLoad.buttonInSight(viewport(offset: 2400)), "reading further down")
    }

    @Test func aShortHistoryOpenedAtItsEndNeverCounts() {
        // The whole feed fits: the button is in sight on the first layout without any scroll.
        #expect(!FeedEarlierLoad.buttonInSight(viewport(offset: 0, content: 420, container: 500)))
        #expect(!FeedEarlierLoad.buttonInSight(viewport(offset: 0, content: 500, container: 500)))
    }

    @Test func aLoadStartsOnlyWhenEveryGuardSaysSo() {
        #expect(may(), "at rest, the button in sight, nothing running")
        #expect(!may(canLoadMore: false), "the start of the chat is there")
        #expect(!may(isLoading: true), "one load at a time")
        #expect(!may(nothing: true), "the last load brought nothing: no loop of empty or failed loads")
        #expect(!may(follows: true), "a feed that follows its end")
        #expect(!may(inSight: false), "the button is not in sight")
    }

    /// A feed that follows its end starts no load by itself, and older rows that land there (a tap on the button while
    /// at the end) hold no place: following keeps the end in sight.
    @Test @MainActor func aLoadWhileFollowingTheEndDoesNothing() {
        #expect(!may(follows: true, inSight: true))
        let memory = FeedScrollMemory()
        memory.measured(viewport(offset: 0))
        let older = FeedAnchorFixtures.render(FeedRowFixtures.blocks(3, from: 90) + FeedRowFixtures.blocks(6), load: .older, over: FeedAnchorFixtures.base)
        memory.willLand(older, over: FeedAnchorFixtures.base)
        #expect(memory.anchorID == nil && memory.target() == nil)
    }

    private func may(
        canLoadMore: Bool = true, isLoading: Bool = false, nothing: Bool = false, follows: Bool = false, inSight: Bool = true
    ) -> Bool {
        FeedEarlierLoad.mayStart(
            canLoadMore: canLoadMore, isLoading: isLoading, lastLoadBroughtNothing: nothing, follows: follows,
            buttonInSight: inSight)
    }
}

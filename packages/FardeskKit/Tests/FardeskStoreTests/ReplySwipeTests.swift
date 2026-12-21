@testable import FardeskStore
import Testing

/// The numbers of the swipe to reply: round 12 row 4.1 (55 pt, a quarter past it, the icon at an eighth).
struct ReplySwipeTests {
    @Test func onlyASidewaysDragAwayFromTheEdgeStarts() {
        #expect(ReplySwipe.starts(dx: 12, dy: 3, startX: 100))
        #expect(!ReplySwipe.starts(dx: 12, dy: 20, startX: 100), "more vertical than sideways: the feed scrolls")
        #expect(!ReplySwipe.starts(dx: -12, dy: 2, startX: 100), "to the left is the details swipe")
        #expect(!ReplySwipe.starts(dx: 30, dy: 2, startX: 10), "from the edge: the edge-back swipe wins")
    }

    @Test func theBubbleFollowsTheFingerThenAQuarterOfTheRest() {
        #expect(ReplySwipe.shown(-20) == 0)
        #expect(ReplySwipe.shown(30) == 30)
        #expect(ReplySwipe.shown(55) == 55)
        #expect(ReplySwipe.shown(155) == 80)
        #expect(ReplySwipe.iconOffset(55) == 55.0 / 8)
        #expect(ReplySwipe.iconOffset(155) == 10)
    }

    @Test func theThresholdAndTheFade() {
        #expect(!ReplySwipe.passed(54.9))
        #expect(ReplySwipe.passed(55))
        #expect(ReplySwipe.iconOpacity(0) == 0)
        #expect(ReplySwipe.iconOpacity(13.75) == 0.5)
        #expect(ReplySwipe.iconOpacity(80) == 1)
    }
}

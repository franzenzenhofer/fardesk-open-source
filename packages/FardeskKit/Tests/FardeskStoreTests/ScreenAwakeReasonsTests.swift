import Testing
@testable import FardeskStore

struct ScreenAwakeReasonsTests {
    @Test func startsWithTheScreenFreeToSleep() {
        #expect(!ScreenAwakeReasons().staysAwake)
    }

    @Test func staysAwakeWhileAnyReasonIsHeld() {
        var reasons = ScreenAwakeReasons()
        reasons.claim(.dictation)
        reasons.claim(.workingChat)
        reasons.release(.dictation)
        #expect(reasons.staysAwake)
        #expect(reasons.isHeld(.workingChat))
        #expect(!reasons.isHeld(.dictation))
        reasons.release(.workingChat)
        #expect(!reasons.staysAwake)
    }

    @Test func claimingTwiceNeedsOnlyOneRelease() {
        var reasons = ScreenAwakeReasons()
        reasons.claim(.dictation)
        reasons.claim(.dictation)
        reasons.release(.dictation)
        #expect(!reasons.staysAwake)
    }

    @Test func releasingWhatWasNeverClaimedChangesNothing() {
        var reasons = ScreenAwakeReasons()
        reasons.release(.dictation)
        #expect(reasons == ScreenAwakeReasons())
    }

    @Test func setFollowsTheCondition() {
        var reasons = ScreenAwakeReasons()
        reasons.set(.workingChat, held: true)
        #expect(reasons.staysAwake)
        reasons.set(.workingChat, held: false)
        #expect(!reasons.staysAwake)
    }
}

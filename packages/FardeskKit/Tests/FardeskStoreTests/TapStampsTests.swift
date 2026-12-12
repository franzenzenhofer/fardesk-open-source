@testable import FardeskStore
import Foundation
import Testing

/// The app's tap clocks (`TapClock`): a tap whose screen never appeared must not be reported later with its old time.
struct TapStampsTests {
    @Test func aStampOlderThanTheLimitIsDroppedNotReported() {
        var stamps = TapStamps()
        let tapped = Date(timeIntervalSince1970: 1_000)
        stamps.start("session.open", at: tapped)
        let late = tapped.addingTimeInterval(TapStamps.maxAge + 1)
        #expect(stamps.take("session.open", now: late) == nil, "a chat opened minutes later is not that tap")
        #expect(stamps.started("session.open") == nil, "the old stamp is gone")
    }

    @Test func aFreshStampIsReportedOnce() {
        var stamps = TapStamps()
        let tapped = Date(timeIntervalSince1970: 1_000)
        stamps.start("session.open", at: tapped)
        #expect(stamps.take("session.open", now: tapped.addingTimeInterval(0.4)) == tapped)
        #expect(stamps.take("session.open", now: tapped.addingTimeInterval(0.5)) == nil, "reported once")
    }

    @Test func aLongerLimitKeepsAnOlderStamp() {
        var stamps = TapStamps()
        let tapped = Date(timeIntervalSince1970: 1_000)
        stamps.start("launch.list", at: tapped)
        let late = tapped.addingTimeInterval(TapStamps.maxAge + 1)
        #expect(stamps.take("launch.list", now: late, maxAge: .infinity) == tapped)
    }
}

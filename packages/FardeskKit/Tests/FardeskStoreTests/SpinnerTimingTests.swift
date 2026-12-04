import Foundation
import Testing
@testable import FardeskStore

/// The spinner never blips (chat feel spec 4.1 and 8): hidden for 50 ms, then a fade, then a minimum time where allowed.
/// Work starts at 10 in every test; `appears` is when the spinner starts to fade in.
struct SpinnerTimingTests {
    private let held = SpinnerTiming.delayAndMinimum
    private let quick = SpinnerTiming.delayOnly
    private let appears = 10 + SpinnerTiming.revealDelay
    private var faded: TimeInterval { appears + SpinnerTiming.fadeIn }
    private var goes: TimeInterval { appears + SpinnerTiming.minimumShown }

    @Test func theNumbersFollowTheSpec() {
        #expect(SpinnerTiming.revealDelay == 0.05)
        #expect(SpinnerTiming.minimumShown == 0.5)
        #expect(SpinnerTiming.fadeIn == MotionPreset.fade.response)
        #expect(SpinnerTiming.minimumShown > SpinnerTiming.fadeIn, "fully shown for a while after the fade")
        #expect(held.delay == 0.05 && held.minimum == 0.5)
        #expect(quick.delay == 0.05 && quick.minimum == 0)
    }

    @Test func hiddenDuringTheDelayAndDueAtItsEnd() {
        #expect(held.decision(started: 10, ended: nil, now: 10) == SpinnerDecision(phase: .hidden, nextChange: appears))
        #expect(held.decision(started: 10, ended: nil, now: 10.04) == SpinnerDecision(phase: .hidden, nextChange: appears))
    }

    @Test func fadesInAfterTheDelayThenStaysShown() {
        let fading = held.decision(started: 10, ended: nil, now: appears)
        #expect(fading == SpinnerDecision(phase: .fadingIn, nextChange: faded))
        #expect(fading.isVisible)
        #expect(held.decision(started: 10, ended: nil, now: faded) == SpinnerDecision(phase: .shown, nextChange: nil))
        #expect(held.decision(started: 10, ended: nil, now: 99) == SpinnerDecision(phase: .shown, nextChange: nil))
    }

    @Test func workThatEndsWithinTheDelayShowsNothing() {
        for timing in [held, quick] {
            for now in [10.03, appears, 10.6, 50] {
                let decision = timing.decision(started: 10, ended: 10.03, now: now)
                #expect(decision == SpinnerDecision(phase: .hidden, nextChange: nil))
                #expect(!decision.isVisible)
            }
        }
        #expect(held.decision(started: 10, ended: appears, now: appears).phase == .hidden, "ending as it would appear shows nothing")
    }

    @Test func aShortWaitStaysItsMinimumTimeOnlyWhereAllowed() {
        let lingering = held.decision(started: 10, ended: 10.1, now: 10.1)
        #expect(lingering == SpinnerDecision(phase: .held, nextChange: goes))
        #expect(lingering.isVisible)
        #expect(held.decision(started: 10, ended: 10.1, now: goes - 0.001).phase == .held)
        #expect(held.decision(started: 10, ended: 10.1, now: goes) == SpinnerDecision(phase: .hidden, nextChange: nil))
        #expect(quick.decision(started: 10, ended: 10.1, now: 10.1) == SpinnerDecision(phase: .hidden, nextChange: nil))
    }

    @Test func aLongWaitGoesTheMomentItEnds() {
        #expect(held.decision(started: 10, ended: 12, now: 12) == SpinnerDecision(phase: .hidden, nextChange: nil))
        #expect(quick.decision(started: 10, ended: 12, now: 12) == SpinnerDecision(phase: .hidden, nextChange: nil))
    }

    @Test func aClockThatNeverStartedShowsNothing() {
        var clock = SpinnerClock(timing: held)
        #expect(!clock.isRunning)
        #expect(clock.decision(at: 5) == SpinnerDecision(phase: .hidden, nextChange: nil))
        clock.end(at: 5)
        #expect(clock.ended == nil && clock.started == nil)
    }

    @Test func aClockFollowsItsWork() {
        var clock = SpinnerClock(timing: held)
        clock.begin(at: 10)
        clock.begin(at: 11)
        #expect(clock.started == 10, "a second begin while it runs changes nothing")
        #expect(clock.isRunning)
        #expect(clock.decision(at: 10.2).phase == .fadingIn)
        clock.end(at: 10.3)
        clock.end(at: 10.4)
        #expect(clock.ended == 10.3, "a second end changes nothing")
        #expect(clock.decision(at: 10.4) == SpinnerDecision(phase: .held, nextChange: goes))
    }

    @Test func workThatStartsAgainWhileTheSpinnerIsHeldContinuesIt() {
        var clock = SpinnerClock(timing: held)
        clock.begin(at: 10)
        clock.end(at: 10.1)
        clock.begin(at: 10.2)
        #expect(clock.started == 10)
        #expect(clock.decision(at: 10.2) == SpinnerDecision(phase: .fadingIn, nextChange: faded))
    }

    @Test func workThatStartsAgainAfterTheSpinnerWentWaitsForTheDelayAgain() {
        var clock = SpinnerClock(timing: held)
        clock.begin(at: 10)
        clock.end(at: 10.02)
        clock.begin(at: 20)
        #expect(clock.started == 20 && clock.ended == nil)
        #expect(clock.decision(at: 20) == SpinnerDecision(phase: .hidden, nextChange: 20 + SpinnerTiming.revealDelay))
    }
}

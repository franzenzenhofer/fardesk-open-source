import FardeskModels
import Foundation
import Testing
@testable import FardeskStore

/// A clock the test sets by hand. Not a mock of a service: a monotonic clock has no other way to be moved.
final class ManualClock: MonotonicClock, @unchecked Sendable {
    private var current: Duration = .zero

    func now() -> Duration { current }
    func advance(_ seconds: Int) { current += .seconds(seconds) }
    func set(_ seconds: Int) { current = .seconds(seconds) }
}

private let timedModes = AppLockMode.allCases.filter(\.locksScreen)

struct AppLockModeTests {
    @Test func rawValuesRoundTrip() throws {
        for mode in AppLockMode.allCases {
            #expect(AppLockMode(rawValue: mode.rawValue) == mode)
            let data = try JSONEncoder().encode(mode)
            #expect(try JSONDecoder().decode(AppLockMode.self, from: data) == mode)
            #expect(!mode.title.isEmpty)
        }
    }

    @Test func pickerOrderAndFlags() {
        #expect(AppLockMode.allCases.map(\.title) == [
            "Off", "Immediately", "After 1 minute", "After 5 minutes", "After 15 minutes", "After 1 hour", "Only for actions",
        ])
        #expect(AppLockMode.allCases.map(\.timeout) == [nil, .zero, .seconds(60), .seconds(300), .seconds(900), .seconds(3600), nil])
        #expect(AppLockMode.allCases.filter(\.locksScreen).count == 5)
        #expect(AppLockMode.allCases.filter(\.gatesActions) == [.onlyForActions])
        #expect(!AppLockMode.off.isOn)
        #expect(AppLockMode.recommended == .afterOneMinute)
        #expect(AppLockMode.off.detail != nil && AppLockMode.afterOneHour.detail == nil)
    }
}

struct AppLockStateTests {
    private func leave(_ state: inout AppLockState, for seconds: Int, clock: ManualClock = ManualClock()) {
        state.phaseChanged(to: .inactive, at: clock.now())
        state.phaseChanged(to: .background, at: clock.now())
        clock.advance(seconds)
        state.phaseChanged(to: .inactive, at: clock.now())
        state.phaseChanged(to: .active, at: clock.now())
    }

    @Test func coldStartIsLockedOnlyForTimedModes() {
        for mode in AppLockMode.allCases {
            #expect(AppLockState(mode: mode).isLocked == mode.locksScreen)
        }
    }

    @Test func boundaryIsLockedAtExactlyTheTimeout() {
        for mode in timedModes where mode != .immediately {
            let timeout = Int(mode.timeoutSeconds ?? 0)
            for (away, locked) in [(timeout - 1, false), (timeout, true), (timeout + 1, true)] {
                var state = AppLockState(mode: mode)
                state.unlock(domainStateHash: nil)
                leave(&state, for: away)
                #expect(state.isLocked == locked, "\(mode) away \(away)")
            }
        }
    }

    @Test func immediatelyLocksAtZeroSeconds() {
        var state = AppLockState(mode: .immediately)
        state.unlock(domainStateHash: nil)
        leave(&state, for: 0)
        #expect(state.isLocked)
    }

    @Test func inactiveNeverStartsOrResetsTheTimer() {
        var state = AppLockState(mode: .afterOneMinute)
        state.unlock(domainStateHash: nil)
        state.phaseChanged(to: .inactive, at: .seconds(0))
        state.phaseChanged(to: .active, at: .seconds(500))
        #expect(!state.isLocked)
        #expect(state.leftAt == nil)
        state.phaseChanged(to: .background, at: .seconds(1000))
        state.phaseChanged(to: .inactive, at: .seconds(1030))
        state.phaseChanged(to: .active, at: .seconds(1040))
        #expect(!state.isLocked)
    }

    @Test func timeInForegroundDoesNotCount() {
        var state = AppLockState(mode: .afterFifteenMinutes)
        state.unlock(domainStateHash: nil)
        let clock = ManualClock()
        clock.set(3 * 3600)
        leave(&state, for: 10, clock: clock)
        #expect(!state.isLocked)
    }

    @Test func failedUnlockDoesNotRestartTheTimer() {
        var state = AppLockState(mode: .afterOneMinute)
        state.unlock(domainStateHash: nil)
        leave(&state, for: 120)
        #expect(state.isLocked)
        state.phaseChanged(to: .background, at: .seconds(200))
        state.phaseChanged(to: .active, at: .seconds(201))
        #expect(state.isLocked)
    }

    @Test func clockMovingBackwardsLocks() {
        var state = AppLockState(mode: .afterOneHour)
        state.unlock(domainStateHash: nil)
        state.phaseChanged(to: .background, at: .seconds(500))
        state.phaseChanged(to: .active, at: .seconds(400))
        #expect(state.isLocked)
    }

    @Test func modeSwitching() {
        var state = AppLockState(mode: .afterFiveMinutes)
        state.unlock(domainStateHash: nil)
        state.setMode(.afterOneMinute)
        #expect(!state.isLocked)
        leave(&state, for: 90)
        #expect(state.isLocked)
        state.setMode(.off)
        #expect(!state.isLocked)
        state.setMode(.onlyForActions)
        #expect(!state.isLocked)
        state.setMode(.afterOneMinute)
        #expect(!state.isLocked)
    }

    @Test func lockNowOnlyWhenTheScreenLocks() {
        var timed = AppLockState(mode: .afterFiveMinutes)
        timed.unlock(domainStateHash: nil)
        timed.lockNow()
        #expect(timed.isLocked)
        var actions = AppLockState(mode: .onlyForActions)
        actions.lockNow()
        #expect(!actions.isLocked)
    }

    @Test func changedBiometricsLockOnce() {
        var state = AppLockState(mode: .afterOneHour)
        state.unlock(domainStateHash: "aaa")
        state.noteDomainState("aaa")
        state.noteDomainState(nil)
        #expect(!state.isLocked)
        state.noteDomainState("bbb")
        #expect(state.isLocked)
        state.unlock(domainStateHash: "bbb")
        state.noteDomainState("bbb")
        #expect(!state.isLocked)
    }

    @Test func coverShowsWhenNotActiveInTimedModes() {
        let timed = AppLockState(mode: .afterOneMinute)
        #expect(timed.showsCover(phase: .inactive) && timed.showsCover(phase: .background))
        #expect(!timed.showsCover(phase: .active))
        #expect(!AppLockState(mode: .onlyForActions).showsCover(phase: .inactive))
        #expect(!AppLockState(mode: .off).showsCover(phase: .background))
    }

    @Test func systemClockCountsForward() {
        let clock = SystemMonotonicClock()
        let first = clock.now()
        #expect(clock.now() >= first)
    }
}

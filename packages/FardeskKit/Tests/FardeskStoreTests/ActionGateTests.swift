import FardeskModels
import Foundation
import Testing
@testable import FardeskStore

struct ActionGateTests {
    private let target = PushTarget(machine: "m", sessionID: "s", requestID: "r")

    @Test func onlyForActionsAsksForEveryActionButDeny() {
        let gate = ActionGate()
        for action in LockedAction.allCases {
            #expect(gate.needsUnlock(action, mode: .onlyForActions, at: .zero) == (action != .deny), "\(action)")
        }
    }

    @Test func graceReusesOneUnlockForThirtySeconds() {
        var gate = ActionGate()
        gate.recordUnlock(at: .seconds(100))
        #expect(!gate.needsUnlock(.send, mode: .onlyForActions, at: .seconds(129)))
        #expect(gate.needsUnlock(.send, mode: .onlyForActions, at: .seconds(131)))
        #expect(gate.needsUnlock(.send, mode: .onlyForActions, at: .seconds(130)))
        #expect(gate.needsUnlock(.send, mode: .onlyForActions, at: .seconds(50)))
    }

    @Test func destructiveActionsAlwaysAskInEveryModeButOff() {
        var gate = ActionGate()
        gate.recordUnlock(at: .seconds(100))
        let always: [LockedAction] = [.allowRisky, .endSession, .removeDevice, .removeMachine, .wipe]
        for mode in AppLockMode.allCases {
            for action in always {
                #expect(gate.needsUnlock(action, mode: mode, at: .seconds(101)) == mode.isOn, "\(mode) \(action)")
            }
        }
    }

    @Test func pairingAnotherDeviceAsksForTheOwnerInEveryModeEvenWithTheLockOffAndInsideTheGrace() {
        var gate = ActionGate()
        for mode in AppLockMode.allCases { #expect(gate.needsUnlock(.pairDevice, mode: mode, at: .seconds(1)), "\(mode)") }
        gate.recordUnlock(at: .seconds(100))
        for mode in AppLockMode.allCases { #expect(gate.needsUnlock(.pairDevice, mode: mode, at: .seconds(101)), "\(mode)") }
        #expect(!ActionGate().needsUnlock(.send, mode: .off, at: .zero))
    }

    @Test func timedModesDoNotAskAgainForOrdinaryActions() {
        let gate = ActionGate()
        for mode in AppLockMode.allCases where mode != .onlyForActions {
            for action in [LockedAction.allow, .plan, .answer, .send, .pause, .newSession] {
                #expect(!gate.needsUnlock(action, mode: mode, at: .zero))
            }
        }
    }

    @Test func everyActionHasAReason() {
        for action in LockedAction.allCases { #expect(!action.reason.isEmpty) }
    }

    @Test func pushActionsMapToGatedActions() {
        #expect(PushAction.decide(.allow, target).lockedAction == .allow)
        #expect(PushAction.decide(.deny, target).lockedAction == nil)
        #expect(PushAction.reply("x", target).lockedAction == .send)
        #expect(PushAction.answer("x", target).lockedAction == .answer)
        #expect(PushAction.open(target).lockedAction == nil)
        #expect(PushAction.wipe.lockedAction == nil)
    }
}

struct HeldActionTests {
    private let target = PushTarget(machine: "m", sessionID: "s", requestID: nil)

    @Test func freshActionIsTakenOnceAndTheSlotEmpties() {
        var held = HeldAction()
        held.hold(.reply("hi", target), at: .seconds(10))
        #expect(held.take(at: .seconds(100)) == .reply("hi", target))
        #expect(held.take(at: .seconds(101)) == nil)
    }

    @Test func staleActionIsDropped() {
        var held = HeldAction()
        held.hold(.reply("hi", target), at: .seconds(10))
        #expect(held.take(at: .seconds(130)) == nil)
        #expect(held.action == nil)
    }

    @Test func secondActionReplacesTheFirst() {
        var held = HeldAction()
        held.hold(.reply("one", target), at: .seconds(0))
        held.hold(.reply("two", target), at: .seconds(5))
        #expect(held.take(at: .seconds(6)) == .reply("two", target))
    }

    @Test func clockMovingBackwardsDrops() {
        var held = HeldAction()
        held.hold(.wipe, at: .seconds(50))
        #expect(held.take(at: .seconds(10)) == nil)
    }
}

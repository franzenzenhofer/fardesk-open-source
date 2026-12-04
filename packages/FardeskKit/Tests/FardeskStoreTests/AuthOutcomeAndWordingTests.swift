import FardeskModels
import Foundation
import Testing
@testable import FardeskStore

/// Stands in for Face ID, which a test runner cannot answer: returns what the test sets.
struct ScriptedAuthenticator: DeviceAuthenticating {
    var outcome: AuthOutcome
    var available: AuthAvailability = .available(.faceID)

    func availability() -> AuthAvailability { available }
    func authenticate(reason: String) async -> AuthOutcome { outcome }
    func domainStateHash() -> String? { "hash" }
}

struct AuthOutcomeMappingTests {
    @Test func everyErrorKindHasADecision() {
        let expected: [AuthErrorKind: AuthDecision] = [
            .userCancel: .stayLocked, .systemCancel: .stayLocked, .appCancel: .stayLocked, .other: .stayLocked,
            .authenticationFailed: .retry, .biometryLockout: .retry, .biometryNotAvailable: .retry,
            .biometryNotEnrolled: .retry, .userFallback: .retry,
            .passcodeNotSet: .turnOffAllowed,
        ]
        #expect(Set(AuthErrorKind.allCases) == Set(expected.keys))
        for (kind, decision) in expected {
            #expect(AuthDecision.decide(.failure(kind)) == decision, "\(kind)")
        }
        #expect(AuthDecision.decide(.success(domainStateHash: nil)) == .unlock)
    }

    @Test func scriptedAuthenticatorFeedsTheDecision() async {
        let granted = ScriptedAuthenticator(outcome: .success(domainStateHash: "h"))
        #expect(AuthDecision.decide(await granted.authenticate(reason: "x")) == .unlock)
        let cancelled = ScriptedAuthenticator(outcome: .failure(.userCancel), available: .passcodeNotSet)
        #expect(AuthDecision.decide(await cancelled.authenticate(reason: "x")) == .stayLocked)
        #expect(cancelled.availability() == .passcodeNotSet)
    }
}

struct LockWordingTests {
    @Test func footerMatchesTheDevice() {
        #expect(LockWording.footer(for: .faceID, onMac: false)
            == "Unlocks with Face ID. Your iPhone passcode also works.")
        #expect(LockWording.footer(for: .touchID, onMac: false)
            == "Unlocks with Touch ID. Your iPhone passcode also works.")
        #expect(LockWording.footer(for: .opticID, onMac: false)
            == "Unlocks with Optic ID. Your iPhone passcode also works.")
        #expect(LockWording.footer(for: .none, onMac: false) == "Unlocks with your iPhone passcode.")
        #expect(LockWording.footer(for: .touchID, onMac: true)
            == "Unlocks with Touch ID, your Apple Watch or your Mac password.")
    }

    @Test func neverNamesAMethodTheDeviceLacks() {
        for kind in [BiometryKind.faceID, .opticID, .none] {
            #expect(!LockWording.footer(for: kind, onMac: false).contains("Touch ID"))
        }
        #expect(!LockWording.footer(for: .touchID, onMac: false).contains("Face ID"))
    }

    @Test func fullFooterAddsTheTimerNoteOnlyForTimedModes() {
        let timed = LockWording.fullFooter(for: .faceID, onMac: false, mode: .afterOneMinute)
        #expect(timed.contains(LockWording.timerNote) && timed.contains(LockWording.systemLockNote))
        let actions = LockWording.fullFooter(for: .faceID, onMac: false, mode: .onlyForActions)
        #expect(!actions.contains(LockWording.timerNote))
        #expect(!LockWording.fullFooter(for: .touchID, onMac: true, mode: .immediately).contains(LockWording.systemLockNote))
    }

    @Test func firstPairingTitleNamesTheMethod() {
        #expect(LockWording.firstPairingTitle(for: .faceID) == "Lock Fardesk with Face ID?")
        #expect(LockWording.firstPairingTitle(for: .none) == "Lock Fardesk with your iPhone passcode?")
    }

    @Test func passcodeAppearsOnlyAsTheIPhonePasscode() {
        let strings = [
            LockWording.noPasscodeUnlock, LockWording.noPasscodeSetting, LockWording.firstPairingBody,
            LockWording.timerNote, LockWording.systemLockNote, LockWording.faceIDUsage, LockWording.unlockReason,
            LockWording.footer(for: .none, onMac: false), LockWording.footer(for: .faceID, onMac: false),
            LockWording.firstPairingTitle(for: .none),
        ] + AppLockMode.allCases.map(\.title) + AppLockMode.allCases.compactMap(\.detail)
        for text in strings {
            let stripped = text.replacingOccurrences(of: "iPhone passcode", with: "")
            #expect(!stripped.localizedCaseInsensitiveContains("passcode"), Comment(rawValue: text))
            #expect(!text.contains("PIN") && !text.localizedCaseInsensitiveContains("pin code"), Comment(rawValue: text))
        }
    }
}

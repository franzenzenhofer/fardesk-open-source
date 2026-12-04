import Foundation

/// What the device can unlock with, for the wording only.
public enum BiometryKind: Equatable, Sendable {
    case none, faceID, touchID, opticID
}

public enum AuthAvailability: Equatable, Sendable {
    case available(BiometryKind)
    /// The device has no passcode: there is nothing to unlock with.
    case passcodeNotSet
}

/// The `LAError` codes the lock distinguishes, without importing LocalAuthentication into the pure store.
public enum AuthErrorKind: Equatable, Sendable, CaseIterable {
    case userCancel, systemCancel, appCancel
    case authenticationFailed
    case biometryLockout, biometryNotAvailable, biometryNotEnrolled
    case passcodeNotSet
    case userFallback
    case other
}

public enum AuthOutcome: Equatable, Sendable {
    case success(domainStateHash: String?)
    case failure(AuthErrorKind)
}

/// What the lock screen does with an outcome.
public enum AuthDecision: Equatable, Sendable {
    /// Open the app.
    case unlock
    /// Show the lock screen with its Unlock button; no automatic second prompt.
    case stayLocked
    /// The credential was wrong or biometry is out of reach; the system policy offers the passcode on the next try.
    case retry
    /// Nothing protects the phone: the lock may be turned off from the lock screen.
    case turnOffAllowed

    public static func decide(_ outcome: AuthOutcome) -> AuthDecision {
        guard case .failure(let kind) = outcome else { return .unlock }
        switch kind {
        case .userCancel, .systemCancel, .appCancel, .other: return .stayLocked
        case .authenticationFailed, .biometryLockout, .biometryNotAvailable, .biometryNotEnrolled, .userFallback: return .retry
        case .passcodeNotSet: return .turnOffAllowed
        }
    }
}

/// The one door to Face ID / Touch ID / Optic ID and the device passcode. Production: `SystemAuthenticator` (app target).
public protocol DeviceAuthenticating: Sendable {
    func availability() -> AuthAvailability
    func authenticate(reason: String) async -> AuthOutcome
    /// SHA-256 of `evaluatedPolicyDomainState`, nil when the device has none.
    func domainStateHash() -> String?
}

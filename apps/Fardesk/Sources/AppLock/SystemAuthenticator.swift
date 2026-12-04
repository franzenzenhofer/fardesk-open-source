import CryptoKit
import FardeskStore
import Foundation
import LocalAuthentication

/// Face ID / Touch ID / Optic ID, then the device passcode (Mac: Touch ID, Apple Watch or the password), through the one
/// policy `.deviceOwnerAuthentication`. Fardesk has no code of its own to check. A new `LAContext` per question, because
/// a context that succeeded once answers "yes" again without asking.
struct SystemAuthenticator: DeviceAuthenticating {
    func availability() -> AuthAvailability {
        let context = LAContext()
        var error: NSError?
        if context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) {
            return .available(biometryKind())
        }
        if (error as? LAError)?.code == .passcodeNotSet { return .passcodeNotSet }
        return .available(.none)
    }

    func authenticate(reason: String) async -> AuthOutcome {
        let context = LAContext()
        do {
            guard try await context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) else {
                return .failure(.authenticationFailed)
            }
            return .success(domainStateHash: Self.hash(context.domainState.biometry.stateHash))
        } catch {
            return .failure(Self.kind(of: error))
        }
    }

    func domainStateHash() -> String? {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return nil }
        return Self.hash(context.domainState.biometry.stateHash)
    }

    /// The biometry the device offers right now; `biometryType` is only set after `canEvaluatePolicy`.
    private func biometryKind() -> BiometryKind {
        let context = LAContext()
        guard context.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: nil) else { return .none }
        switch context.biometryType {
        case .faceID: return .faceID
        case .touchID: return .touchID
        case .opticID: return .opticID
        default: return .none
        }
    }

    private static func hash(_ state: Data?) -> String? {
        state.map { SHA256.hash(data: $0).map { String(format: "%02x", $0) }.joined() }
    }

    private static func kind(of error: Error) -> AuthErrorKind {
        guard let code = (error as? LAError)?.code else { return .other }
        switch code {
        case .userCancel: return .userCancel
        case .systemCancel: return .systemCancel
        case .appCancel: return .appCancel
        case .authenticationFailed: return .authenticationFailed
        case .biometryLockout: return .biometryLockout
        case .biometryNotAvailable: return .biometryNotAvailable
        case .biometryNotEnrolled: return .biometryNotEnrolled
        case .passcodeNotSet: return .passcodeNotSet
        case .userFallback: return .userFallback
        default: return .other
        }
    }
}

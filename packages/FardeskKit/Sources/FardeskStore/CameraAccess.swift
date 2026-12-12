import Foundation

/// Whether the pairing panel may use the camera, and what it may say about it (R14, #426). Only an allowed camera
/// may be called a scanner: every other state shows what is wrong and the way out, never "point the camera at the code".
public enum CameraAccess: Equatable, Sendable {
    case checking, allowed, refused, restricted, unsupported

    /// The system's answer, as the app reads it from AVFoundation (kept here so the mapping is tested).
    public enum Authorization: Equatable, Sendable {
        case notDetermined, authorized, denied, restricted
    }

    /// The normal scan instruction ("Point the camera at the code") is true only while the camera works.
    public var scanInstructionShown: Bool { self == .allowed }

    /// The state the system already decided, or nil when it still has to be asked (`notDetermined`).
    public static func decided(supported: Bool, authorization: Authorization) -> CameraAccess? {
        guard supported else { return .unsupported }
        switch authorization {
        case .authorized: return .allowed
        case .denied: return .refused
        case .restricted: return .restricted
        case .notDetermined: return nil
        }
    }

    /// What the panel shows after the app became active again: a decision made meanwhile (in Settings) replaces the
    /// shown state; an undecided system leaves it as it is, so returning never asks a second time.
    public static func refreshed(current: CameraAccess, supported: Bool, authorization: Authorization) -> CameraAccess {
        decided(supported: supported, authorization: authorization) ?? current
    }
}

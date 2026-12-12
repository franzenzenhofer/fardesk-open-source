@testable import FardeskStore
import Testing

/// R14 (#426): the pairing panel tells the user to aim a camera only while the camera is allowed.
struct CameraAccessTests {
    private let everyState: [CameraAccess] = [.checking, .allowed, .refused, .restricted, .unsupported]

    @Test func onlyAnAllowedCameraShowsTheScanInstruction() {
        for state in everyState {
            #expect(state.scanInstructionShown == (state == .allowed), "\(state)")
        }
    }

    @Test func theSystemsAnswerMapsToTheStateTheScreenShows() {
        #expect(CameraAccess.decided(supported: true, authorization: .authorized) == .allowed)
        #expect(CameraAccess.decided(supported: true, authorization: .denied) == .refused)
        #expect(CameraAccess.decided(supported: true, authorization: .restricted) == .restricted)
        #expect(CameraAccess.decided(supported: true, authorization: .notDetermined) == nil, "still to be asked")
        for authorization in [CameraAccess.Authorization.authorized, .denied, .restricted, .notDetermined] {
            #expect(CameraAccess.decided(supported: false, authorization: authorization) == .unsupported)
        }
    }

    @Test func returningFromSettingsWithAChangedPermissionUpdatesTheSamePanel() {
        #expect(CameraAccess.refreshed(current: .refused, supported: true, authorization: .authorized) == .allowed)
        #expect(CameraAccess.refreshed(current: .allowed, supported: true, authorization: .denied) == .refused)
    }

    @Test func returningWithTheDenialUnchangedKeepsTheStateAndNeverAsksAgain() {
        #expect(CameraAccess.refreshed(current: .refused, supported: true, authorization: .denied) == .refused)
        #expect(CameraAccess.refreshed(current: .restricted, supported: true, authorization: .restricted) == .restricted)
        #expect(CameraAccess.refreshed(current: .checking, supported: true, authorization: .notDetermined) == .checking,
                "an undecided system is not asked on return: the first request is still the only one")
    }
}

import FardeskModels
import Foundation

/// The routes of pairing and device tokens.
extension FardeskAPI {
    // MARK: Auth

    /// Exchanges the one-time code of a pairing link for a device token (no bearer needed).
    public func pair(code: String, deviceName: String) async throws -> LoginResult {
        try await post(["v1", "auth", "pair"], PairRequest(code: code, deviceName: deviceName))
    }

    /// Opens a pairing window on this daemon (feature `pairOtherDevice`): a single-use code for 2 minutes and the link of it.
    /// Only the device that opened the window can read and close it.
    public func openPairWindow() async throws -> PairCodeResult {
        try await post(["v1", "auth", "pair-code"])
    }

    /// Where the window stands; asking keeps an open window open (the daemon closes one that nobody asks for within 10 seconds).
    public func pairWindowStatus(windowID: String) async throws -> PairWindowStatus {
        try await send(APIRequest(method: .get, segments: ["v1", "auth", "pair-window"], query: [URLQueryItem(name: "window", value: windowID)]))
    }

    public func closePairWindow(windowID: String) async throws {
        let _: OkResult = try await send(APIRequest(method: .post, segments: ["v1", "auth", "pair-window", "close"], query: [URLQueryItem(name: "window", value: windowID)]))
    }

    public func logout(apnsToken: String?) async throws {
        let _: OkResult = try await post(["v1", "auth", "logout"], LogoutRequest(apnsToken: apnsToken))
    }

    public func authDevices() async throws -> AuthDeviceList {
        try await send(APIRequest(method: .get, segments: ["v1", "auth", "devices"]))
    }

    public func revoke(device: String?) async throws -> RevokeResult {
        try await post(["v1", "auth", "revoke"], RevokeRequest(device: device))
    }
}

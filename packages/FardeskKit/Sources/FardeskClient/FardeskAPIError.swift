import FardeskModels
import Foundation

public enum FardeskAPIError: Error, Sendable, LocalizedError {
    /// The daemon answered with a contract `ErrorResponse`.
    case server(status: Int, response: ErrorResponse)
    /// The machine could not be reached (timeout, refused, offline).
    case transport(URLError)
    /// The address is not http inside the tailnet: Fardesk only connects there.
    case insecureAddress(URL)
    /// The answer was not the JSON the contract promises.
    case decoding(String)

    public var errorDescription: String? {
        switch self {
        case .server(_, let response) where response.error.code == .tailscaleUnavailable: Self.tailscaleUnavailableNotice
        case .server(_, let response): response.error.message
        case .transport(let error) where TunnelRefusal.isRefusal(error): TunnelRefusal.notice
        case .transport(let error): error.localizedDescription
        case .insecureAddress(let url): "\(url.absoluteString) is not an http address inside your tailnet: Fardesk only connects there."
        case .decoding(let detail): "Unexpected answer from the machine: \(detail)"
        }
    }

    /// The contract error code when the daemon answered with one.
    public var code: ErrorCode? {
        guard case .server(_, let response) = self else { return nil }
        return response.error.code
    }

    /// The token was revoked on a daemon: the client must wipe everything local.
    public var isTokenRevoked: Bool { code == .tokenRevoked }

    /// The token is bound to the Tailscale node the device paired from, and this call came from another one: pair again.
    public var isDeviceMoved: Bool { code == .deviceMoved }

    /// The daemon does not take this device's token: unknown, revoked, or bound to another Tailscale node.
    public var refusesLogin: Bool {
        [.tokenRevoked, .unauthorized, .deviceMoved, .masterTokenWrongNode].contains(code)
    }

    /// "Not now": nothing answered, or the daemon is busy, or something it needs is away for the moment. The same call can
    /// work a little later; every other refusal stays until something changes.
    public var isPassing: Bool {
        if case .transport = self { return true }
        return [.internal, .machineOffline, .rateLimited, .tailscaleUnavailable].contains(code)
    }

    /// What the app says when the daemon could not ask its Tailscale who is calling.
    public static let tailscaleUnavailableNotice = "Tailscale on that computer is not running"
    static let deviceMovedFallback = "This device was paired from another Tailscale device. Pair again."
}

extension Error {
    /// True when any `FardeskAPIError` in this error says the token was revoked.
    public var isTokenRevoked: Bool { (self as? FardeskAPIError)?.isTokenRevoked ?? false }

    /// True when any `FardeskAPIError` in this error says the device was paired from another Tailscale node.
    public var isDeviceMoved: Bool { (self as? FardeskAPIError)?.isDeviceMoved ?? false }

    /// The daemon's own words for a moved device ("... Pair again.").
    public var deviceMovedMessage: String { (self as? FardeskAPIError)?.errorDescription ?? FardeskAPIError.deviceMovedFallback }

    /// The failure record the computer wrote for this error (feature "failure-records"); nil for any other error and from
    /// an older daemon.
    public var failureId: String? {
        guard case .server(_, let response)? = self as? FardeskAPIError else { return nil }
        return response.error.failureId
    }
}

extension URLError {
    static func refused(byStandIn name: String) -> URLError {
        URLError(.userAuthenticationRequired, userInfo: [NSLocalizedDescriptionKey: "\(name) stands in for the hub and does not take this device's key"])
    }

    /// A stand-in did not take this device's key.
    public var isRefusedByStandIn: Bool { code == .userAuthenticationRequired }
}

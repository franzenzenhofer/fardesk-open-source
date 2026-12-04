import FardeskClient
import FardeskModels
import Foundation

/// Direct mode (no hub): what this device itself can tell from a failed request (STATES.md M4, M5, M7).
/// The hub, when there is one, tells the same kinds from its own probe (`HubMachine.reason`).
enum DirectDiagnosis {
    /// A refused connection means the computer answered but nothing listens (the daemon is not running); no
    /// answer at all means the computer is asleep or off, or Tailscale is stopped there; anything else is unknown.
    static func reason(of error: any Error) -> HubReason {
        guard let code = urlError(of: error)?.code else { return .unknown }
        switch code {
        case .cannotConnectToHost: return .daemonNotRunning
        case .timedOut, .notConnectedToInternet, .cannotFindHost, .networkConnectionLost, .dnsLookupFailed,
             .appTransportSecurityRequiresSecureConnection: return .notReachable
        default: return .unknown
        }
    }

    /// The request was sent and nothing came back in time: while the connection stood this is "slow" (M2), not "gone".
    static func isTimeout(_ error: any Error) -> Bool {
        urlError(of: error)?.code == .timedOut
    }

    private static func urlError(of error: any Error) -> URLError? {
        if case .transport(let urlError) = error as? FardeskAPIError { return urlError }
        return error as? URLError
    }
}

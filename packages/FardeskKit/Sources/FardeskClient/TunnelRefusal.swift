import Foundation

/// The system's refusal of a request to a tailnet address before any connection.
///
/// Fardesk speaks plain HTTP only to addresses in 100.64.0.0/10, and the apps carry the transport-security exception
/// for that range. Still, for a moment after the device wakes or changes its network (the Tailscale tunnel is coming
/// back), the system answers such a request at once with "the App Transport Security policy requires the use of a
/// secure connection" (seen on a phone, 2026-12-02). The address is the right one and nothing was sent, so the same
/// request is safe to try again, also a POST. The user never reads the system's sentence.
public enum TunnelRefusal {
    /// The pauses before the further tries: the tunnel is usually back within a second.
    public static let pauses: [Duration] = [.milliseconds(250), .milliseconds(750), .seconds(2)]

    /// What the user reads when the refusal stays.
    public static let notice = "No connection to the computer right now: Tailscale on this device is reconnecting. Try again in a moment."

    public static func isRefusal(_ error: URLError) -> Bool {
        error.code == .appTransportSecurityRequiresSecureConnection
    }

    /// Runs `operation`; a refusal is tried again after each pause, and thrown after the last one. Any other error and
    /// a cancellation are thrown at once. The real sleep is in the body, never a default argument (why: `ChatSearch.init`).
    static func retrying<Result: Sendable>(
        sleep: (@Sendable (Duration) async throws -> Void)? = nil,
        operation: @Sendable () async throws -> Result
    ) async throws -> Result {
        let sleep = sleep ?? { try await Task.sleep(for: $0) }
        for pause in pauses {
            do {
                return try await operation()
            } catch let error as URLError where isRefusal(error) {
                try await sleep(pause)
            }
        }
        return try await operation()
    }
}

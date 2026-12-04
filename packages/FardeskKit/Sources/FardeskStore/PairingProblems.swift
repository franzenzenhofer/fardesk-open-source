import FardeskModels
import Foundation

/// Where a pairing stopped. Only these words are ever reported, never the link, the code, a token or an address.
public enum PairingStep: String, Sendable, CaseIterable {
    case tailscale
    case readLink = "read the link"
    case wrongHub = "check the hub address"
    case exchange = "exchange the code"
    case hubCheck = "check the hub"
    case storeLogin = "store the login"
}

/// A failed pairing as a report: the step and the error domain and code, nothing else. The report waits in the
/// telemetry queue (small, capped, saved on the device) and reaches a machine with the first successful connection.
public enum PairingProblem {
    public static let area = "pairing"

    /// "domain code" of an error, or the daemon's own error code; no message text, which could hold an address.
    public static func code(of error: any Error) -> String { error.telemetryCode }

    public static func report(step: PairingStep, code: String?, identity: TelemetryIdentity, at now: Date) -> TelemetryReport {
        TelemetryReport(
            at: now,
            message: "Pairing failed at step: \(step.rawValue)" + (code.map { " (\($0))" } ?? ""),
            area: area,
            appVersion: identity.appVersion,
            build: identity.build,
            platform: identity.platform,
            code: code
        )
    }

    /// The queued pairing problems as plain text to paste into a message, oldest first; one line each.
    public static func text(_ reports: [TelemetryReport]) -> String {
        let lines = reports.sorted { $0.at < $1.at }.map { item in
            let time = item.at.formatted(.iso8601.year().month().day().time(includingFractionalSeconds: false).timeZone(separator: .omitted))
            return "\(time) | \(item.message) | Fardesk \(item.appVersion) (\(item.build)) on \(item.platform)"
        }
        return lines.joined(separator: "\n")
    }
}

extension AppModel {
    /// The pairing problems still waiting to be delivered, oldest first.
    public var pairingProblems: [TelemetryReport] {
        configuration.telemetry.pending.filter { $0.area == PairingProblem.area }.sorted { $0.at < $1.at }
    }

    /// Queues a failed pairing. Never takes the link, so it cannot leak it.
    func recordPairingFailure(step: PairingStep, error: (any Error)? = nil) {
        configuration.telemetry.enqueue(
            PairingProblem.report(
                step: step,
                code: error.map(PairingProblem.code(of:)),
                identity: configuration.telemetryIdentity,
                at: Date()
            )
        )
    }
}

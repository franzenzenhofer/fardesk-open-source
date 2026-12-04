import CryptoKit
import Foundation

/// Where a pairing window stands (`GET /v1/auth/pair-window`). A value this app does not know reads as `unknown`.
public enum PairWindowState: String, TolerantEnum {
    case open, paired, locked, expired, abandoned, closed, cancelled, none, unknown
}

/// The device that used a pairing window: its name, its id and the tailnet device it came from (nil on the computer itself).
public struct PairedDevice: Codable, Sendable, Hashable {
    public let deviceName: String
    public let deviceId: String
    public let tailnetDevice: String?

    public init(deviceName: String, deviceId: String, tailnetDevice: String? = nil) {
        self.deviceName = deviceName
        self.deviceId = deviceId
        self.tailnetDevice = tailnetDevice
    }
}

/// The answer of `GET /v1/auth/pair-window?window=<id>`. Asking keeps an open window open.
public struct PairWindowStatus: Codable, Sendable, Hashable {
    public let state: PairWindowState
    public let expiresAt: Date?
    public let paired: PairedDevice?

    public init(state: PairWindowState, expiresAt: Date? = nil, paired: PairedDevice? = nil) {
        self.state = state
        self.expiresAt = expiresAt
        self.paired = paired
    }
}

extension PairCodeResult {
    /// The id the daemon knows the window of this code by: the hex SHA-256 of the code. Nobody but the holder of the code can compute it.
    public var windowID: String {
        SHA256.hash(data: Data(code.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

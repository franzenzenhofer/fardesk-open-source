import Foundation

/// The kind of device a repair was started from (#560), coarse on purpose: the platform, never a name.
public enum DevicePlatform: String, Sendable, Codable, CaseIterable {
    case phone
    case tablet
    case mac
    case unknown

    /// The platform this build runs on; the iOS app says `tablet` itself on an iPad (`AppModelConfiguration`).
    #if os(macOS)
    public static let current = DevicePlatform.mac
    #elseif os(iOS)
    public static let current = DevicePlatform.phone
    #else
    public static let current = DevicePlatform.unknown
    #endif
}

/// Who asked for a repair and whether that person can reach the affected computer (#560). A phone, a tablet and an
/// unknown device are away; a Mac is at the computer only when it IS the affected computer (its own tailnet address is
/// the machine's address), else it is controlling another computer and away too. Captured at the tap, separately from
/// the target, the route and where a helper runs.
public struct InitiatingDevice: Equatable, Sendable, Codable {
    public enum Presence: String, Equatable, Sendable, Codable {
        case atTarget
        case away
    }

    public let platform: DevicePlatform
    public let presence: Presence

    public init(platform: DevicePlatform, presence: Presence) {
        self.platform = platform
        self.presence = presence == .atTarget && platform == .mac ? .atTarget : .away
    }

    /// The device of a tap on `platform` about a computer at `targetHost` (the host of its address), given this device's
    /// own addresses. Unknown host or addresses: away, the default for remote help.
    public static func at(_ platform: DevicePlatform, targetHost: String?, ownAddresses: Set<String>) -> InitiatingDevice {
        guard platform == .mac, let host = targetHost?.lowercased() else { return InitiatingDevice(platform: platform, presence: .away) }
        let local = loopbackHosts.contains(host) || ownAddresses.contains(host)
        return InitiatingDevice(platform: platform, presence: local ? .atTarget : .away)
    }

    static let loopbackHosts: Set<String> = ["127.0.0.1", "::1", "localhost"]

    /// The sentence every repair instruction carries about the person (the one place, #561).
    public var sentence: String {
        switch (platform, presence) {
        case (.mac, .atTarget):
            "The owner tapped Fix it on this same computer. Still do the fix yourself; the owner should not have to type a command."
        case (.mac, .away):
            "The owner tapped Fix it on another Mac that controls this computer from elsewhere: the owner cannot see or touch this computer's screen."
        case (.phone, _):
            "The owner tapped Fix it on a phone and is away from the computer."
        case (.tablet, _):
            "The owner tapped Fix it on a tablet and is away from the computer."
        case (.unknown, _):
            "The owner tapped Fix it on a device that is not at this computer."
        }
    }

    /// The device in a few words, for the screen: "this phone", "this Mac".
    public var noun: String {
        switch platform {
        case .phone: "this phone"
        case .tablet: "this tablet"
        case .mac: "this Mac"
        case .unknown: "this device"
        }
    }
}

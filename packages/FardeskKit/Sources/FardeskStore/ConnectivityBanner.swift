import Foundation

#if canImport(Darwin)
import Darwin
#endif

/// The line at the top of the machine list that explains why nothing answers.
public enum ConnectivityBanner: Equatable, Sendable {
    case notOnTailscale
    case tailscaleOnButSilent

    public var text: String { text(on: .current) }

    public func text(on device: PairingDevice) -> String {
        switch self {
        case .notOnTailscale: "\(TailscaleRequirement.offHere(on: device))."
        case .tailscaleOnButSilent:
            "No machine answers. In the Tailscale app, switch Tailscale off and on."
        }
    }

    /// The telemetry line when the banner appears on screen or goes away, nil when nothing changed. The report is queued
    /// and reaches the hub once a machine answers again, with how long the banner showed (`AppModel.showConnectivityBanner`).
    /// `restarted`: the banner went because the app connects again (launch, foreground, reconnect), not because a machine
    /// answered; it comes back after its quiet time if nothing answers (`ConnectivityBannerClock`).
    public static func report(from old: ConnectivityBanner?, to new: ConnectivityBanner?, restarted: Bool = false) -> String? {
        switch (old, new) {
        case (nil, nil): nil
        case (nil, let now?): "no machine answers: \(now.reportName)"
        case (let was?, nil) where restarted: "connecting again, banner hidden after: \(was.reportName)"
        case (let was?, nil): "machines answer again after: \(was.reportName)"
        case (let was?, let now?): was == now ? nil : "no machine answers: \(now.reportName)"
        }
    }

    private var reportName: String {
        switch self {
        case .notOnTailscale: "Tailscale off"
        case .tailscaleOnButSilent: "Tailscale on, no handshake (switch Tailscale off and on)"
        }
    }

    /// Both cases come with a button that opens the Tailscale app (`ConnectivityBannerView`): to turn it on, or to switch
    /// a stuck tunnel off and on (seen 2026-11-24: Tailscale on, no handshake with any machine, fixed by switching it).
    /// The banner for the current situation, or nil when nothing is wrong.
    /// `tailscaleIsOn` is only read once every machine has failed to answer.
    public static func decide(connections: [ConnectionState], tailscaleIsOn: () -> Bool) -> ConnectivityBanner? {
        guard !connections.isEmpty else { return nil }
        let settled = connections.allSatisfy { $0 != .connecting }
        let answered = connections.contains(.online) || connections.contains(.loggedOut)
        guard settled, !answered else { return nil }
        return tailscaleIsOn() ? .tailscaleOnButSilent : .notOnTailscale
    }
}

/// Reads this device's network interfaces: Tailscale is on when a `utun` interface carries an
/// address in 100.64.0.0/10 (the CGNAT range Tailscale hands out).
public enum TailscaleInterface {
    public static func isUp() -> Bool {
        !addresses().isEmpty
    }

    /// This device's own tailnet addresses ("100.64.0.x"): a Mac that IS the affected computer finds the machine's
    /// address among them (`InitiatingDevice`, #560).
    public static func addresses() -> Set<String> {
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0, let first = list else { return [] }
        defer { freeifaddrs(list) }
        var found: Set<String> = []
        var node: UnsafeMutablePointer<ifaddrs>? = first
        while let current = node {
            defer { node = current.pointee.ifa_next }
            let name = String(cString: current.pointee.ifa_name)
            guard name.hasPrefix("utun"), let address = current.pointee.ifa_addr,
                  address.pointee.sa_family == sa_family_t(AF_INET) else { continue }
            let value = address.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
            if isCGNAT(value) { found.insert(dotted(value)) }
        }
        return found
    }

    static func dotted(_ address: UInt32) -> String {
        [24, 16, 8, 0].map { String((address >> UInt32($0)) & 0xFF) }.joined(separator: ".")
    }

    /// 100.64.0.0/10: the first octet is 100 and the top two bits of the second are 01.
    static func isCGNAT(_ address: UInt32) -> Bool {
        (address & 0xFFC0_0000) == 0x6440_0000
    }
}

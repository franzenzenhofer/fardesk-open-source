import FardeskModels
import Foundation

/// Why a machine is not fully online, in words a non-specialist can act on (STATES.md rows M2-M7). Tapping the header
/// of such a machine shows this; the hub's own probe (`HubMachine.reason`) knows best, without a hub the phone says what
/// it sees itself (`DirectDiagnosis`).
public struct OfflineReason: Equatable, Sendable, Identifiable {
    public enum Kind: Equatable, Sendable {
        /// M2: answers late while the connection stands.
        case slow
        /// M3: Tailscale is off on this device.
        case tailscaleOffHere
        /// M4: no answer; the computer is asleep or off, or Tailscale is stopped there.
        case notReachable
        /// M4, as the hub knows it: its own Tailscale shows that computer offline (asleep, off, or Tailscale stopped there).
        case notOnTailscale
        /// M5: the computer is on Tailscale but the daemon does not run.
        case daemonNotRunning
        /// M6: the machine refused this device's token.
        case refused
        /// M7: no answer and no reason known yet.
        case unknown
        /// M7, as the hub reports a computer it has not looked at yet: offline, never answered, no reason known.
        case notChecked
    }

    public var id: String { "\(machineName)-\(kind)" }
    public let kind: Kind
    public let machineName: String
    public let text: String

    /// The sheet's title: the machine's name.
    public var title: String { machineName }
    /// Only a refused token has a way out in the app: pairing again (M6).
    public var offersPairAgain: Bool { kind == .refused }

    public init(kind: Kind, machineName: String, lastAnswer: Date?, timeZone: TimeZone = .current, now: Date = .now) {
        self.kind = kind
        self.machineName = machineName
        text = Self.text(kind, machine: machineName, lastAnswer: lastAnswer, timeZone: timeZone, now: now)
    }

    /// The reason for this machine, or nil when it is fully online (M1). `tailscaleIsOnHere` is read by the caller once.
    public init?(machine: MachineState, tailscaleIsOnHere: Bool, timeZone: TimeZone = .current, now: Date = .now) {
        guard let kind = Self.kind(of: machine, tailscaleIsOnHere: tailscaleIsOnHere) else { return nil }
        self.init(kind: kind, machineName: machine.shownName, lastAnswer: machine.lastSeen, timeZone: timeZone, now: now)
    }

    public static func kind(of machine: MachineState, tailscaleIsOnHere: Bool) -> Kind? {
        switch machine.connection {
        case .online: return machine.reason == .slow ? .slow : nil
        case .loggedOut: return .refused
        case .connecting, .offline:
            if !tailscaleIsOnHere { return .tailscaleOffHere }
            switch machine.reason {
            case .refused: return .refused
            case .daemonNotRunning: return .daemonNotRunning
            case .notOnTailscale: return .notOnTailscale
            case .notReachable, .slow: return .notReachable
            case .unknown where machine.connection == .offline(lastSeen: nil): return .notChecked
            case .unknown, nil: return .unknown
            }
        }
    }

    static func text(_ kind: Kind, machine: String, lastAnswer: Date?, timeZone: TimeZone, now: Date) -> String {
        switch kind {
        case .slow:
            "\(machine) answers slowly. It may be busy or on a weak network. Fardesk keeps trying."
        case .tailscaleOffHere:
            "Tailscale is off on this phone, and Fardesk needs it. Open the Tailscale app and turn it on."
        case .notReachable:
            "\(machine) does not answer. It may be asleep, off or without Tailscale."
        case .notOnTailscale:
            "\(machine) is not on Tailscale. It may be asleep or off. On that computer, turn Tailscale on."
        case .daemonNotRunning:
            "Fardesk is not running on \(machine). Run `fardeskd status` on that computer."
        case .refused:
            "\(machine) no longer accepts this device. Pair again: run `fardeskd pair` on that computer. \(TailscaleRequirement.pairAnotherDeviceHint)"
        case .notChecked:
            "Fardesk is checking \(machine). If this stays, make sure that computer is awake and runs Tailscale."
        case .unknown:
            "No answer from \(machine) \(since(lastAnswer, timeZone: timeZone, now: now)). Check that the computer is awake and runs Tailscale."
        }
    }

    private static let monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

    /// "since 09:15" for today, "since 24 Nov, 09:15" for an earlier day.
    static func since(_ date: Date?, timeZone: TimeZone, now: Date) -> String {
        guard let date else { return "so far" }
        return "since \(clock(date, timeZone: timeZone, now: now))"
    }

    /// "09:15" for today, "24 Nov, 09:15" for an earlier day (a bare time would read as today's), in `timeZone`.
    static func clock(_ date: Date, timeZone: TimeZone, now: Date) -> String {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timeZone
        let parts = calendar.dateComponents([.day, .month, .hour, .minute], from: date)
        let time = String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
        if calendar.isDate(date, inSameDayAs: now) { return time }
        let month = monthNames[max(0, min(11, (parts.month ?? 1) - 1))]
        return "\(parts.day ?? 1) \(month), \(time)"
    }
}

extension AppModel {
    /// The reason for one machine that is not fully online, read when its header is tapped (never in a view body loop);
    /// nil when it is fully online.
    public func offlineReason(for machine: MachineState) -> OfflineReason? {
        OfflineReason(machine: machine, tailscaleIsOnHere: configuration.tailscaleIsOn())
    }
}

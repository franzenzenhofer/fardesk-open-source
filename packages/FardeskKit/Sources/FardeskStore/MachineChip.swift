import FardeskModels
import Foundation

/// One chip of the table of contents at the top of the session list: the computer, its system logo in the status colour and how many of its
/// chats live. The chips are navigation only: how many chats need the owner shows once, in the row at the top of the
/// list (owner, 2026-11-26, #205). A tap jumps to the computer's section, whose header says why it is offline.
public struct MachineChip: Equatable, Sendable, Identifiable {
    public let id: UUID
    public let name: String
    public let isOnline: Bool
    /// The computer's system, drawn in place of the status dot and in its colour (owner, 2026-12-03).
    public let logo: MachineLogo
    /// "3 live" while chats live on an online computer; nil otherwise. The chip may drop it when it does not fit.
    public let liveText: String?
    /// What VoiceOver and the UI tests read whatever part of the chip fits: the name, then "3 live" or the header's word
    /// for a computer that is not fully online ("Offline", "Slow" ...).
    public let accessibilityLabel: String

    public init(machine: MachineState, now: Date) {
        let presentation = MachinePresentation(machine: machine, now: now)
        let live = machine.activeSessions.count
        id = machine.id
        name = machine.shownName
        isOnline = machine.isOnline
        logo = MachineLogo(os: machine.machine?.os ?? machine.hubInfo?.os, distro: machine.machine?.distro ?? machine.hubInfo?.distro)
        liveText = machine.isOnline && live > 0 ? "\(live) live" : nil
        accessibilityLabel = [name, presentation.headerWord ?? liveText].compactMap(\.self).joined(separator: ", ")
    }
}

/// Where a tap on a computer's chip scrolls the list. A List cannot scroll to a section header, so the jump goes to the
/// computer's first row (a little below the top, its header in sight); a computer without rows (offline, filtered, no
/// chats) jumps to the last row before its section, put at the top, so its header with the reason follows right below.
public enum ChipJump {
    public struct Section: Equatable, Sendable {
        public let id: UUID
        public let rows: [String]
        public init(id: UUID, rows: [String]) {
            self.id = id
            self.rows = rows
        }
    }

    public enum Target: Equatable, Sendable {
        /// The row with this id; `atTop`: the row goes to the very top (the target's header follows below it).
        case row(String, atTop: Bool)
        /// No row before it either: the header's own anchor (the list's top part).
        case header
    }

    public static func target(for machineID: UUID, in sections: [Section]) -> Target {
        guard let index = sections.firstIndex(where: { $0.id == machineID }) else { return .header }
        if let first = sections[index].rows.first { return .row(first, atTop: false) }
        let before = sections[..<index].last { !$0.rows.isEmpty }
        return before?.rows.last.map { .row($0, atTop: true) } ?? .header
    }
}

/// The logo of a computer's system (owner, 2026-12-03): the Apple logo for a Mac, the distribution's logo for a Linux
/// machine (the ID of its os-release, `Machine.distro`), the Linux penguin for a distribution without one here, the
/// Windows logo, else a plain computer. The logos are template images in the app, tinted with the state colour.
public enum MachineLogo: Equatable, Sendable {
    /// The system symbol "apple.logo".
    case apple
    /// A template image of the app's asset catalog ("os-ubuntu").
    case asset(String)
    /// The system symbol of a plain computer: the system is not known.
    case computer

    /// os-release IDs and the logo each one shows; an ID not listed shows the penguin ("os-linux").
    static let distroAssets: [String: String] = [
        "ubuntu": "os-ubuntu", "arch": "os-archlinux", "archarm": "os-archlinux", "fedora": "os-fedora",
        "debian": "os-debian", "linuxmint": "os-linuxmint", "manjaro": "os-manjaro", "manjaro-arm": "os-manjaro",
        "opensuse": "os-opensuse", "opensuse-tumbleweed": "os-opensuse", "opensuse-leap": "os-opensuse",
        "nixos": "os-nixos", "pop": "os-popos", "raspbian": "os-raspberrypi", "alpine": "os-alpinelinux",
        "centos": "os-centos", "rhel": "os-redhat", "gentoo": "os-gentoo", "endeavouros": "os-endeavouros",
        "kali": "os-kalilinux", "elementary": "os-elementary", "zorin": "os-zorin", "rocky": "os-rockylinux",
        "almalinux": "os-almalinux", "artix": "os-artixlinux", "slackware": "os-slackware", "mx": "os-mxlinux",
        "neon": "os-kdeneon",
    ]

    public init(os: MachineOS?, distro: String?) {
        switch os {
        case .macos: self = .apple
        case .linux: self = .asset(distro.flatMap { Self.distroAssets[$0] } ?? "os-linux")
        case .windows: self = .asset("os-windows")
        case .unknown, nil: self = .computer
        }
    }
}

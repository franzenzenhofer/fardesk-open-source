import Foundation

/// Why a machine is not fully online, as the hub tells it (`HubMachine.reason`, STATES.md M2-M7). A value this app does not know reads as `unknown`.
public enum HubReason: String, TolerantEnum {
    case slow, refused, unknown
    case notReachable = "not-reachable"
    case notOnTailscale = "not-on-tailscale"
    case daemonNotRunning = "daemon-not-running"
}

/// Contract name `HubMachine`: how the hub last saw one machine. The hub itself is first.
public struct HubMachine: Codable, Sendable, Hashable {
    public let name: String
    public let online: Bool
    public let hub: Bool
    public let lastSeen: Date?
    public let latencyMs: Int?
    /// Why the machine is offline, in plain words; nil when online.
    public let problem: String?
    /// The technical cause behind `problem` ("connection refused (ECONNREFUSED)"), for diagnostics; nil when online.
    public let detail: String?
    /// The kind of problem behind `problem` (slow, no answer, service not running, token refused); nil from a hub that does not say, and while fully online.
    public let reason: HubReason?
    public let sessions: Int
    public let waiting: Int
    public let working: Int
    /// The machine's operating system; nil from a hub that does not say yet.
    public let os: MachineOS?
    /// The machine's Linux distribution as it reports it (feature `osDistro`); nil when the hub does not say.
    public let distro: String?
    /// What people call the machine; nil = it is shown under `name` (feature `machineDisplayName`).
    public let displayName: String?

    public init(
        name: String, online: Bool, hub: Bool = false, lastSeen: Date? = nil, latencyMs: Int? = nil,
        problem: String? = nil, detail: String? = nil, reason: HubReason? = nil, sessions: Int = 0, waiting: Int = 0, working: Int = 0,
        os: MachineOS? = nil, distro: String? = nil, displayName: String? = nil
    ) {
        self.name = name
        self.online = online
        self.hub = hub
        self.lastSeen = lastSeen
        self.latencyMs = latencyMs
        self.problem = problem
        self.detail = detail
        self.reason = reason
        self.sessions = sessions
        self.waiting = waiting
        self.working = working
        self.os = os
        self.distro = distro
        self.displayName = displayName
    }

    /// Whether a screen would draw the same for both: the latency counts in steps of 100 ms (a live reading jitters on every
    /// poll), the last-seen time only while the machine is offline.
    public func sameDisplay(as other: HubMachine) -> Bool {
        name == other.name && online == other.online && hub == other.hub && problem == other.problem && reason == other.reason
            && os == other.os && displayName == other.displayName && sessions == other.sessions && waiting == other.waiting && working == other.working
            && latencyMs.map { $0 / 100 } == other.latencyMs.map { $0 / 100 }
            && (online || lastSeen == other.lastSeen)
    }

    private enum CodingKeys: String, CodingKey {
        case name, online, hub, lastSeen, latencyMs, problem, detail, reason, sessions, waiting, working, os, distro, displayName
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        online = try c.decode(Bool.self, forKey: .online)
        hub = try c.decode(Bool.self, forKey: .hub)
        lastSeen = try c.decode(Date?.self, forKey: .lastSeen)
        latencyMs = try c.decode(Int?.self, forKey: .latencyMs)
        problem = try c.decode(String?.self, forKey: .problem)
        detail = try c.decode(String?.self, forKey: .detail)
        reason = try c.decodeIfPresent(HubReason.self, forKey: .reason)
        sessions = try c.decode(Int.self, forKey: .sessions)
        waiting = try c.decode(Int.self, forKey: .waiting)
        working = try c.decode(Int.self, forKey: .working)
        os = try c.decodeIfPresent(MachineOS.self, forKey: .os)
        distro = try c.decodeIfPresent(String.self, forKey: .distro)
        displayName = try c.decodeIfPresent(String.self, forKey: .displayName)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name)
        try c.encode(online, forKey: .online)
        try c.encode(hub, forKey: .hub)
        try c.encode(lastSeen, forKey: .lastSeen)
        try c.encode(latencyMs, forKey: .latencyMs)
        try c.encode(problem, forKey: .problem)
        try c.encode(detail, forKey: .detail)
        try c.encodeIfPresent(reason, forKey: .reason)
        try c.encode(sessions, forKey: .sessions)
        try c.encode(waiting, forKey: .waiting)
        try c.encode(working, forKey: .working)
        try c.encodeIfPresent(os, forKey: .os)
        try c.encodeIfPresent(distro, forKey: .distro)
        try c.encodeIfPresent(displayName, forKey: .displayName)
    }
}

/// Contract name `HubState`: `GET /v1/hub`, the single source of truth for "is machine X online".
public struct HubState: Codable, Sendable, Hashable {
    public let hub: String
    public let checkedAt: Date
    public let machines: [HubMachine]
    /// The computers that take over while the hub is away, best first; nil when it has none, and from a hub before 4.49.
    public let standIns: [HubStandIn]?

    public init(hub: String, checkedAt: Date, machines: [HubMachine], standIns: [HubStandIn]? = nil) {
        self.hub = hub
        self.checkedAt = checkedAt
        self.machines = machines
        self.standIns = standIns
    }
}

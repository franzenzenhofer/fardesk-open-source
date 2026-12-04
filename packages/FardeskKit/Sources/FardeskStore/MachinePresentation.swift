import FardeskModels
import Foundation

/// One machine as the machines screen of the app and `fardesk machines` show it: the status text
/// is made here once, so the app and the CLI cannot disagree.
public struct MachinePresentation: Equatable, Sendable {
    /// After this many seconds of "Connecting" the header says "No answer" (STATES.md M7).
    public static let noAnswerAfter: TimeInterval = 10

    public let name: String
    public let statusLabel: String
    /// The one word in the list header next to the name (STATES.md M1-M7): nil while fully online, "Slow", "Offline",
    /// "Pair again", "Connecting" or, after 10 s, "No answer".
    public let headerWord: String?
    public let isOnline: Bool
    /// The colour of the status dot: green online, orange logged out or refused, grey otherwise (also while slow).
    public let state: StateTone
    public let lastSeenLabel: String?
    /// "since 5m" for an offline machine whose last contact is known: read after the status "Offline".
    public let offlineSinceLabel: String?
    public let isDimmed: Bool
    /// Why an offline machine is offline, in the hub's words (hub mode only).
    public let problem: String?
    public let latencyLabel: String?
    public let sessions: Int?
    public let waiting: Int?
    public let working: Int?

    public init(machine: MachineState, now: Date) {
        let status = Self.status(of: machine.connection, now: now)
        let word = Self.word(connection: machine.connection, reason: machine.reason, connectingFor: now.timeIntervalSince(machine.connectingSince))
        name = machine.shownName
        statusLabel = word == .slow ? "Slow" : status.label
        headerWord = word.text
        isOnline = status.isOnline
        state = word.tone ?? StateTone(connection: machine.connection)
        lastSeenLabel = status.lastSeen
        offlineSinceLabel = status.offlineSince
        isDimmed = status.isDimmed
        let info = machine.hubInfo
        problem = status.isOnline ? nil : info?.problem
        latencyLabel = status.isOnline ? info?.latencyMs.map(Self.latency) : nil
        sessions = info?.sessions
        waiting = info?.waiting
        working = info?.working
    }

    /// A machine exactly as `GET /v1/hub` reports it (what `fardesk machines` prints in hub mode).
    public init(hub info: HubMachine, now: Date) {
        let connection: ConnectionState = info.online ? .online : .offline(lastSeen: info.lastSeen)
        let status = Self.status(of: connection, now: now)
        let word = Self.word(connection: connection, reason: info.reason, connectingFor: 0)
        name = info.name
        statusLabel = word == .slow ? "Slow" : status.label
        headerWord = word.text
        isOnline = info.online
        state = word.tone ?? StateTone(connection: connection)
        lastSeenLabel = status.lastSeen
        offlineSinceLabel = status.offlineSince
        isDimmed = status.isDimmed
        problem = info.online ? nil : info.problem
        latencyLabel = info.online ? info.latencyMs.map(Self.latency) : nil
        sessions = info.sessions
        waiting = info.waiting
        working = info.working
    }

    private struct Status {
        let label: String
        let isOnline: Bool
        let lastSeen: String?
        let offlineSince: String?
        let isDimmed: Bool
    }

    /// The header word of STATES.md M1-M7 with the colour it forces (nil: the colour of the connection).
    private enum HeaderWord: Equatable {
        case none, slow, offline, notChecked, pairAgain, connecting, noAnswer

        var text: String? {
            switch self {
            case .none: nil
            case .slow: "Slow"
            case .offline: "Offline"
            case .notChecked: "Not checked yet"
            case .pairAgain: "Pair again"
            case .connecting: "Connecting"
            case .noAnswer: "No answer"
            }
        }

        var tone: StateTone? {
            switch self {
            case .slow: .inactive
            case .pairAgain: .needsYou
            case .none, .offline, .notChecked, .connecting, .noAnswer: nil
            }
        }
    }

    private static func word(connection: ConnectionState, reason: HubReason?, connectingFor: TimeInterval) -> HeaderWord {
        switch connection {
        case .online: reason == .slow ? .slow : .none
        case .loggedOut: .pairAgain
        case .offline(let lastSeen):
            if reason == .refused { .pairAgain } else if lastSeen == nil, reason == .unknown { .notChecked } else { .offline }
        case .connecting: connectingFor >= noAnswerAfter ? .noAnswer : .connecting
        }
    }

    private static func status(of connection: ConnectionState, now: Date) -> Status {
        switch connection {
        case .online: Status(label: "Online", isOnline: true, lastSeen: nil, offlineSince: nil, isDimmed: false)
        case .connecting: Status(label: "Connecting", isOnline: false, lastSeen: nil, offlineSince: nil, isDimmed: false)
        case .loggedOut: Status(label: "Logged out", isOnline: false, lastSeen: nil, offlineSince: nil, isDimmed: true)
        case .offline(let lastSeen):
            Status(
                label: "Offline", isOnline: false,
                lastSeen: lastSeen.map { "Last seen \(RelativeTimeFormat.sentence(from: $0, to: now))" },
                offlineSince: lastSeen.map { RelativeTimeFormat.since(from: $0, to: now) }, isDimmed: true
            )
        }
    }

    private static func latency(_ milliseconds: Int) -> String { "\(milliseconds) ms" }
}

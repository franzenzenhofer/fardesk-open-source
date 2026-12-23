import FardeskModels

/// The four state colours of the app, as meaning (docs/design/COLOUR-CODING.md). The app maps each to one
/// colour in `StateColor`; nothing else in the app may colour a state. `hex` is the one table of the badge colours
/// for every target that cannot import the app's design system (widgets, Live Activity).
public enum StateTone: Equatable, Sendable {
    /// Red: broken, error, failed, or an action that breaks something (End session, Revoke).
    case broken
    /// Orange: waiting on the human (permission, question, a choice, logging in again).
    case needsYou
    /// Green: online, OK, working fine, live.
    case ok
    /// A session that finished its turn and waits for the next message: black as a row glyph, blue as badge, dot and
    /// words (COLOUR-CODING.md), so "your turn" stands out from grey (stopped).
    case ready
    /// Grey: stopped, offline, connecting, queued, plain information.
    case inactive
}

extension StateTone {
    /// The badge colour of this meaning as 0xRRGGBB (COLOUR-CODING.md): green working, blue your turn, orange needs
    /// you, grey stopped, red broken. Widgets and the Live Activity read these instead of writing their own.
    public var hex: UInt32 {
        switch self {
        case .ok: 0x297851
        case .needsYou: 0xD9480F
        case .broken: 0xB3261E
        case .ready: 0x0A60E0
        case .inactive: 0x737680
        }
    }
}

extension StateTone {
    /// A working session is green, a waiting one orange, one whose turn ended black, a stopped one grey.
    public init(status: SessionStatus) {
        self = switch status {
        case .working: .ok
        case .waiting: .needsYou
        case .idle: .ready
        case .ended, .unknown: .inactive
        }
    }

    /// Online is green; a machine that refused the token needs a new login (orange); the rest is grey.
    public init(connection: ConnectionState) {
        self = switch connection {
        case .online: .ok
        case .loggedOut: .needsYou
        case .connecting, .offline: .inactive
        }
    }

    /// A hub that does not answer breaks the whole app (red); connecting is grey; reachable shows nothing (green).
    public init(hub: HubStatus) {
        self = switch hub {
        case .reachable: .ok
        case .connecting, .standIn: .inactive
        case .unreachable: .broken
        }
    }

    /// Failed is red; the rest is grey (the one check of "the computer has it" is grey too; only the two checks of
    /// "Claude got it" are blue, `DeliveryFooter`).
    public init(outbox state: PendingMessage.State) {
        self = switch state {
        case .failed: .broken
        case .queued, .sending, .sent, .delivered, .held, .keptOnHub: .inactive
        }
    }

    public init(notice state: ActionFeedback.State) {
        self = switch state {
        case .succeeded: .ok
        case .failed: .broken
        case .running, .info: .inactive
        }
    }

    public init(step state: StepLog.State) {
        self = switch state {
        case .done: .ok
        case .failed: .broken
        case .running: .inactive
        }
    }
}

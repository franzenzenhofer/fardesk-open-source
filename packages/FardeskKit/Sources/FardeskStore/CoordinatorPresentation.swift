import Foundation

/// The words and rules of the Coordinator: its row, its empty screen, and the computer it runs on.
public enum CoordinatorPresentation {
    public static let title = "Coordinator"
    public static let symbol = "point.3.connected.trianglepath.dotted"
    /// The row's line while nothing was said yet.
    public static let emptyRowText = "Ask about any chat, or give it work"
    public static let emptyStateText =
        "One chat about all your other chats. It knows what runs on every computer, passes work on to the right chat or starts a new one, and tells you when it is done. It runs on your hub, or on your computer when it is the only one, and has no shell unless you turn that on there."
    public static let suggestions = ["What needs me?", "What is running right now?", "Find an old chat", "Start a chat in a project"]

    public static let describeTitle = "Describe it"
    public static let describePlaceholder = "e.g. crawler on Linux, new worktree, fix the redirect tests"
    public static let describeButton = "Ask Coordinator"
    private static let newSessionPrefix = "Start a new Claude session: "

    /// The line under the screen title: "Coordinator · <machine>".
    public static func screenSubtitle(machine: String) -> String {
        "\(title)\(TextSeparator.dot)\(machine)"
    }

    /// Shown instead of the composer while the machine's Coordinator is turned off (`coordinator.enabled:
    /// false`; it is there by default, so only that line turns it off).
    public static func offText(machineName: String) -> String {
        "The Coordinator is turned off on \(machineName): its config.json says \"coordinator.enabled\": false. Remove that line there and restart fardeskd to have it back."
    }

    /// Whether the Coordinator can be used now (STATES.md K1-K3): nil while there is no machine at all (no row).
    /// `tailscaleIsOn` is read only when its computer is not online.
    public static func access(machines: [MachineState], tailscaleIsOn: () -> Bool) -> CoordinatorAccess? {
        guard let hub = defaultMachine(in: machines) else { return nil }
        if hub.isOnline { return hub.machine?.coordinatorEnabled ?? true ? .available : .off(hubName: hub.shownName) }
        guard let reason = OfflineReason(machine: hub, tailscaleIsOnHere: tailscaleIsOn()) else { return .available }
        // While it is only being connected there is nothing to say yet: the last answer stays, as in every other row.
        return hub.connection == .connecting && reason.kind == .unknown ? .available : .hubOffline(reason)
    }

    /// The text sent from the New Session sheet, or nil when the field is blank.
    public static func newSessionPrompt(describing text: String) -> String? {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : newSessionPrefix + trimmed
    }

    /// The machine the Coordinator opens on (there is always one, owner 2026-12-02): the hub while it runs it or is not
    /// known to have it off; else the first online machine that reports one (a computer without a hub runs its own);
    /// else the hub, the first online machine, the first listed (the screen always opens).
    public static func defaultMachine(in machines: [MachineState]) -> MachineState? {
        let hub = machines.first { $0.hubInfo?.hub == true }
        if let hub, hub.machine?.coordinatorEnabled != false { return hub }
        let reporting = machines.first { $0.isOnline && $0.machine?.coordinatorEnabled == true }
        return reporting ?? hub ?? machines.first(where: \.isOnline) ?? machines.first
    }
}

/// Whether the Coordinator can be used (STATES.md K1-K3). Its row opens in every state; only a Coordinator that is turned off has no chat to read.
public enum CoordinatorAccess: Equatable, Sendable {
    /// K1: its computer is online and runs it: the row shows the last answer.
    case available
    /// K2: switched off on the hub.
    case off(hubName: String)
    /// K3: its computer is not online, for one of the reasons M2-M7.
    case hubOffline(OfflineReason)

    /// What the row says in place of the last answer; nil while the Coordinator works.
    public var words: String? {
        switch self {
        case .available: nil
        case .off(let hubName): "Turned off on \(hubName)"
        case .hubOffline(let reason): reason.text
        }
    }
}

extension SessionRef {
    /// Stands for "the Coordinator's chat of this machine, nothing said yet": its first message waits under this id.
    public static func pendingCoordinator(on machineID: UUID) -> SessionRef {
        SessionRef(machineID: machineID, sessionID: "")
    }

    public var isPendingCoordinator: Bool { sessionID.isEmpty }
}

import Foundation

/// The words and rules of the Coordinator entry points: the pinned row, the empty state and the
/// "Describe it" field of the New Session sheet.
public enum CoordinatorPresentation {
    public static let title = "Coordinator"
    public static let symbol = "point.3.connected.trianglepath.dotted"
    public static let emptyStateText =
        "Claude Code on your hub, or on your computer when it is the only one. It reads, starts, answers, clears and ends chats on all your machines, finds old ones and pings your phone. It has no shell unless its computer turns on full tools."
    public static let suggestions = ["What needs me?", "Why is a chat waiting?", "Find an old chat", "Start a chat in a project"]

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

    /// The sheet the toolbar button opens while the Coordinator is turned off on the hub (STATES.md K2).
    public static func offSheetText(hubName: String) -> String {
        offText(machineName: hubName)
    }

    /// What the toolbar button shows and does (STATES.md K1-K3): nil while there is no machine at all (no button).
    /// `tailscaleIsOn` is read only when the hub machine is not online.
    public static func button(machines: [MachineState], tailscaleIsOn: () -> Bool) -> CoordinatorButton? {
        guard let hub = defaultMachine(in: machines) else { return nil }
        if hub.isOnline { return hub.machine?.coordinatorEnabled ?? true ? .available : .off(hubName: hub.shownName) }
        guard let reason = OfflineReason(machine: hub, tailscaleIsOnHere: tailscaleIsOn()) else { return .available }
        return .hubOffline(reason)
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

/// The three states of the Coordinator toolbar button (STATES.md K1-K3).
public enum CoordinatorButton: Equatable, Sendable {
    /// K1: the hub machine is online and the Coordinator is enabled: a black button that opens the chat.
    case available
    /// K2: switched off on the hub: grey with a small dot; opens a sheet with `CoordinatorPresentation.offSheetText`.
    case off(hubName: String)
    /// K3: the hub machine is not online: grey with a small dot; opens that machine's reason sheet (M2-M7).
    case hubOffline(OfflineReason)

    /// Grey with a small dot (K2, K3).
    public var showsDot: Bool { self != .available }
}

extension SessionRef {
    /// Stands for "the coordinator session of this machine, not started yet". It is the list
    /// selection of the Coordinator row; the empty-state screen replaces it with the real session.
    public static func pendingCoordinator(on machineID: UUID) -> SessionRef {
        SessionRef(machineID: machineID, sessionID: "")
    }

    public var isPendingCoordinator: Bool { sessionID.isEmpty }
}

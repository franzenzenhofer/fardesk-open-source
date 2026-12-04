import FardeskModels

/// Whether a Mac's daemon may drive Ghostty (#157), in the words the machine's settings show. Starting a chat in a
/// terminal tab needs it; without it, New Session still works and starts the chat without a tab. Nil when the machine
/// cannot open terminal tabs at all, or when control is allowed.
public struct GhosttyControlPresentation: Equatable, Sendable {
    /// The macOS dialog that asks for it; the daemon runs as `node`.
    public static let dialog = "\"node\" wants access to control \"Ghostty\""
    public static let settingsPath = "System Settings > Privacy & Security > Automation > node > Ghostty"

    public let title: String
    public let detail: String

    public init?(machine: Machine, name: String) {
        guard machine.supports(.openTerminal) else { return nil }
        let withoutTab = "Until then, new chats start without a terminal tab."
        switch machine.ghosttyAutomation {
        case .ok:
            return nil
        case .pending:
            title = "Ghostty control: needs Allow on \(name)"
            detail = "macOS asks \(Self.dialog). Click Allow on \(name). \(withoutTab)"
        case .denied:
            title = "Ghostty control: refused on \(name)"
            detail = "Turn it on in \(Self.settingsPath) on \(name), then check again. \(withoutTab)"
        case .unknown:
            title = "Ghostty control: not confirmed on \(name)"
            detail = "Check again, then click Allow if macOS asks \(Self.dialog) on \(name). \(withoutTab)"
        }
    }
}

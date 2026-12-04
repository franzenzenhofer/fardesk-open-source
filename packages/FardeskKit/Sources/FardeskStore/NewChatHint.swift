/// The line in an empty new chat: where it runs, and that the first message goes in the composer.
public enum NewChatHint {
    /// nil when creating the chat failed: the card above the composer says why instead.
    public static func text(state: NewChatState, folder: String, machine: String) -> String? {
        switch state {
        case .waitingForFirstMessage: "New chat in \(folder) on \(machine). It starts with your first message."
        case .creating: "Opening chat in \(folder) on \(machine). Write your first message."
        case .created: "New chat in \(folder) on \(machine). Write your first message."
        case .failed: nil
        }
    }
}

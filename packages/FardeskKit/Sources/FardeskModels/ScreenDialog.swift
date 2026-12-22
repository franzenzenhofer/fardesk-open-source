/// A dialog of the agent that no request describes, read from the chat's terminal (feature "screen-dialogs").
/// `GET /v1/sessions/:id/screen-dialog` answers a `ScreenDialogResult`; `POST` the same path with a
/// `ScreenDialogAnswerRequest` types the chosen number, only into the very dialog the phone showed (409 otherwise).

/// One option of the dialog: its number (the key that chooses it, or its place from the top when the terminal shows none),
/// and its words as the terminal shows them.
public struct ScreenChoice: Codable, Sendable, Hashable {
    public let digit: String
    public let label: String

    public init(digit: String, label: String) {
        self.digit = digit
        self.label = label
    }
}

/// The dialog's own words and its choices. No choices: answer at the computer (it offers none, or `cut`, too long to
/// show whole). `id` goes back with an answer.
public struct ScreenDialog: Codable, Sendable, Hashable {
    public let id: String
    public let text: String
    public let choices: [ScreenChoice]
    public let cut: Bool
    public let readAt: String

    public init(id: String, text: String, choices: [ScreenChoice], cut: Bool, readAt: String) {
        self.id = id
        self.text = text
        self.choices = choices
        self.cut = cut
        self.readAt = readAt
    }
}

/// `shown`: the dialog was read (`dialog`); false: there is none to show, and `reason` says why in plain words.
public struct ScreenDialogResult: Codable, Sendable, Hashable {
    public let shown: Bool
    public let dialog: ScreenDialog?
    public let reason: String?

    public init(shown: Bool, dialog: ScreenDialog?, reason: String?) {
        self.shown = shown
        self.dialog = dialog
        self.reason = reason
    }
}

public struct ScreenDialogAnswerRequest: Codable, Sendable, Hashable {
    public let id: String
    public let digit: String

    public init(id: String, digit: String) {
        self.id = id
        self.digit = digit
    }
}

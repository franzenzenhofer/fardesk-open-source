import FardeskModels

/// "Chat about this": the user does not answer a question but wants to talk first. Owner rule (#143): every question
/// that still waits for the user offers it, whatever its shape (several questions, multi-select) and wherever it waits:
/// on the phone, or in the terminal dialog at the computer, where the daemon presses Escape before the message goes in.
/// Its words are `CardWords.chatAboutThis`.
public enum QuestionChat {
    public static func isOffered(for question: QuestionActivity) -> Bool {
        question.state == .pending || question.state == .terminal
    }
}

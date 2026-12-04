import Foundation

/// How a text from elsewhere (the search's net, #212) joins what the owner already typed in a composer: nothing of his
/// is lost. His words stay first, as he left them; the new text follows after a blank line, so the cursor at the end
/// sits right after the text he is about to read. A text that is already at the end is not added a second time.
public enum ComposerFill {
    public static func joined(draft: String, adding text: String) -> String {
        let kept = String(draft.reversed().drop(while: \.isWhitespace).reversed())
        guard !kept.isEmpty else { return text }
        guard !kept.hasSuffix(text) else { return draft }
        return kept + "\n\n" + text
    }
}

extension AppModel {
    /// Whether a screen may offer to ask the Coordinator (the search's net): there is a machine to run it, and it is
    /// not switched off there. The same two facts decide the list header's Coordinator icon and the list's row.
    public var offersCoordinator: Bool { hubMachineID != nil && coordinatorEnabled }

    /// The chat whose composer the Coordinator's screen shows: its session, else the key of its first message.
    public var coordinatorComposerRef: SessionRef? { coordinatorRef ?? coordinatorPendingRef }

    /// Whether `ref` is the Coordinator's composer (its session, or its first message before the session exists).
    func isCoordinatorComposer(_ ref: SessionRef) -> Bool { ref.isPendingCoordinator || isCoordinator(ref) }

    /// Puts `text` into the Coordinator's composer after what the owner typed there (`ComposerFill`). Nothing is sent.
    /// It goes through the Coordinator's one draft: a field on screen takes it at once, the next one starts with it,
    /// and the field takes the focus so the keyboard is up. Nil without a machine.
    @discardableResult
    public func fillCoordinatorComposer(_ text: String) -> SessionRef? {
        guard let ref = coordinatorComposerRef else { return nil }
        drafts.setText(ComposerFill.joined(draft: drafts.text(.coordinator), adding: text), for: .coordinator)
        return ref
    }
}

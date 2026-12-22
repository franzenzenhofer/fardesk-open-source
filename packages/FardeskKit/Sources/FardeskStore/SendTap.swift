/// What a tap on Send does first (#577). When the app lock is about to ask, the reply field and its draft on disk keep the
/// message until the owner has answered: an app that ends while the prompt is open loses nothing. Without a prompt ahead
/// the field empties at the tap. The unlock counts for the send that follows (`ActionGate.graceSeconds`), so
/// `sendComposed`, which asks the gate for every path, does not ask a second time.
@MainActor
public final class SendTap {
    /// The steps of one tap, in their order: `save` writes the draft now, `isStillThere` says whether the field still
    /// holds the message of this tap, `leave` empties the field and hands the message over.
    public struct Steps {
        let save: () -> Void
        let isStillThere: () -> Bool
        let leave: () -> Void

        public init(save: @escaping () -> Void, isStillThere: @escaping () -> Bool, leave: @escaping () -> Void) {
            self.save = save
            self.isStillThere = isStillThere
            self.leave = leave
        }
    }

    private var isAsking = false

    public init() {}

    /// `leave` runs at most once per tap, and never after a refusal. A second tap while the prompt is open does nothing.
    /// The task is the open prompt; nil when nothing was asked.
    @discardableResult
    public func begin(promptAhead: Bool, gate: @escaping SendGate, steps: Steps) -> Task<Void, Never>? {
        guard !isAsking else { return nil }
        guard promptAhead else {
            steps.leave()
            return nil
        }
        isAsking = true
        steps.save()
        return Task {
            let allowed = await gate(.send)
            isAsking = false
            if allowed, steps.isStillThere() { steps.leave() }
        }
    }
}

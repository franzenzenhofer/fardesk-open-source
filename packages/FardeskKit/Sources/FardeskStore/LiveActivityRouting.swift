import Foundation

/// What the extension writer tells the Live Activity controller. Every command names the chat it was computed for,
/// so a result that arrives after the owner pinned another chat cannot touch the new one (R13, #425).
public enum LiveActivityCommand: Sendable, Equatable {
    /// New content for the activity of this chat.
    case update(SessionRef, LiveActivityContent)
    /// This chat ended or went idle: only its own activity ends.
    case end(SessionRef)
    /// Logout, lock or wipe: every activity ends.
    case endAll
}

/// The decisions of the Live Activity controller as pure functions, so they are tested once. The controller asks
/// again inside every queued closure, because the pin can change while work waits in the queue.
public enum LiveActivityRouting {
    public enum Decision: Sendable, Equatable {
        case update(LiveActivityContent)
        case end
        case ignore
    }

    public static func decide(_ command: LiveActivityCommand, pinned: SessionRef?) -> Decision {
        switch command {
        case .endAll:
            return .end
        case .update(let ref, let content):
            return ref == pinned ? .update(content) : .ignore
        case .end(let ref):
            return ref == pinned ? .end : .ignore
        }
    }

    /// A queued start only runs while its chat is still the pinned one, and a start that failed clears the pin
    /// only then too: a stale failed start of A must not unpin B.
    public static func startStillWanted(_ ref: SessionRef, pinned: SessionRef?) -> Bool {
        ref == pinned
    }
}

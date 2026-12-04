import FardeskClient
import FardeskModels
import Foundation

/// The Coordinator's chat once it ended (#221). The session list hides an ended Coordinator, so the app kept the last
/// state it had seen ("Your turn") and sent plain messages the ended chat refused. The hub's `GET /v1/coordinator`
/// now says the status; these rules turn it into what the screen shows and where a message goes.
public enum CoordinatorEnd {
    static let hadStopped = "The Coordinator had stopped. Retry starts it again."
    static let couldNotTake = "The Coordinator could not take the message. Retry sends it again."

    /// The one line a message to the Coordinator that could not be sent shows, never the daemon's text with a session
    /// id: a refusal of the chat (409) means it had stopped, and Retry then goes through the Coordinator, which starts it.
    /// The full error still goes to the failure record.
    public static func notSentLine(for error: any Error) -> String {
        guard case .server(_, let response)? = error as? FardeskAPIError, response.error.code == .conflict else { return couldNotTake }
        return hadStopped
    }

    /// The Coordinator's summary as its screen shows it: marked ended when the hub said so after the summary's last
    /// change (a summary that changed later is the Coordinator running again). `endedSeenAt` nil = not known to have ended.
    public static func summary(_ found: SessionSummary?, endedSeenAt: Date?) -> SessionSummary? {
        guard let found, let endedSeenAt, found.status != .ended else { return found }
        return found.updatedAt <= endedSeenAt.addingTimeInterval(Outbox.clockSkew) ? found.markedEnded() : found
    }
}

extension AppModel {
    /// The Coordinator's own chat on the hub.
    public func isCoordinator(_ ref: SessionRef) -> Bool { ref == coordinatorRef }

    /// True for the Coordinator's own chat while it is known to have ended: a message to it goes through
    /// `POST /v1/coordinator`, which continues the conversation with its tools, never through a plain resume.
    public func coordinatorHasEnded(_ ref: SessionRef) -> Bool {
        guard isCoordinator(ref) else { return false }
        guard let summary = sessionOrBrowsed(ref) else { return coordinatorEndedSeenAt != nil }
        return summary.status == .ended
    }

    /// Takes in what the hub said about its Coordinator. An older hub sends no status: nothing changes then.
    func noteCoordinator(_ state: CoordinatorState, at now: Date = Date()) {
        setCoordinatorSession(state.sessionId)
        switch state.status {
        case .ended?: coordinatorEndedSeenAt = now
        case .working?, .waiting?, .idle?: coordinatorEndedSeenAt = nil
        case .unknown?, nil: break
        }
    }

    /// The Coordinator was just asked and runs again.
    func noteCoordinatorStarted(_ sessionID: String) {
        setCoordinatorSession(sessionID)
        coordinatorEndedSeenAt = nil
    }
}

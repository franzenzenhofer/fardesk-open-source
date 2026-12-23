import FardeskModels
import FardeskStore
import Foundation
import Observation

/// Where the detail column is. The Coordinator is a route of its own: opening it never turns into a session.
enum Route: Hashable {
    case session(SessionRef)
    case coordinator
    /// The "Older chats" screen of one machine.
    case older(UUID)
}

/// UI state shared by the list, the session screen and the notification handlers:
/// which screen is open and which destructive action waits for a confirmation.
@MainActor
@Observable
final class SessionCoordinator {
    var route: Route? {
        didSet {
            if route != oldValue { navigationGuard.didNavigate() }
        }
    }
    /// Keeps a slow row action from pulling the user out of a newer chat (#550).
    @ObservationIgnored var navigationGuard = NavigationGuard()
    /// A session waiting for the End Session confirmation.
    var killTarget: SessionRef?
    /// A stopped chat waiting for the Start fresh confirmation, with the summary the new chat copies.
    var startFreshTarget: StartFreshTarget?
    /// Chats on which a context-menu action that opens a chat (Resume, Fork, Fix it ...) still runs: a second tap waits.
    var runningRowActions: Set<SessionRef> = []
    /// The chat whose Session info sheet (name, colour, picture, pin) is open: "Edit chat" and a tap on the title set it.
    var infoTarget: SessionRef?
    var terminalTarget: SessionRef?
    var showsNewSession = false
    /// What the New chat sheet starts with ("Change something" fills it as it was); nil = the last choices.
    var newSessionPreset: NewSessionDraft?
    /// The chat whose start failed and that the sheet's new chat replaces ("Change something").
    var newSessionReplaces: SessionRef?
    var showsSettings = false
    /// Counts the texts put into the Coordinator's composer from elsewhere (the search's net): its screen makes the
    /// composer again on each, so the composer shows the text also when the screen was open already.
    private(set) var coordinatorFills = 0

    /// The Coordinator's screen with `text` in its composer, after what the owner typed there. Nothing is sent.
    func openCoordinator(filling text: String, in model: AppModel) {
        guard model.fillCoordinatorComposer(text) != nil else { return }
        coordinatorFills += 1
        if route != .coordinator { TapClock.start("coordinator.open") }
        route = .coordinator
    }

    /// The open session, as most callers think of it. The Coordinator's chat always opens as the Coordinator's screen.
    var selection: SessionRef? {
        get {
            switch route {
            case .session(let ref): ref
            case .coordinator, .older, nil: nil
            }
        }
        set {
            route = newValue.map { $0.sessionID == SessionSummary.coordinatorID ? .coordinator : .session($0) }
        }
    }

    /// The New chat sheet filled in as a failed start had it: its new chat replaces that one (#217).
    func showNewSession(changing ref: SessionRef, draft: NewSessionDraft?) {
        newSessionPreset = draft
        newSessionReplaces = ref
        showsNewSession = true
    }

    func reset() {
        route = nil
        killTarget = nil
        startFreshTarget = nil
        infoTarget = nil
        terminalTarget = nil
        showsNewSession = false
        newSessionPreset = nil
        newSessionReplaces = nil
        showsSettings = false
    }
}

import FardeskModels
import Foundation

/// "Fix it" (Actions menu, and the card of a chat stuck at the computer): starts a fresh Claude that looks at the stuck
/// session and gets it going again. It runs on the session's own computer; when that computer does not answer, the
/// coordinator on the hub gets the job (it can reach the other computers). Both down: a plain notice, nothing else.
public enum FixItPlan: Equatable, Sendable {
    case onMachine(UUID)
    case onCoordinator(UUID)
    case nowhere

    public static func decide(sessionMachineOnline: Bool, sessionMachine: UUID, hub: UUID?, hubOnline: Bool, coordinatorEnabled: Bool) -> FixItPlan {
        if sessionMachineOnline { return .onMachine(sessionMachine) }
        if let hub, hub != sessionMachine, hubOnline, coordinatorEnabled { return .onCoordinator(hub) }
        return .nowhere
    }

    /// "Fix it: <title of the stuck chat>", within the label length the daemon takes.
    public static func name(for session: SessionSummary) -> String {
        UTF16Limit.cut("Fix it: \(session.displayTitle)", to: SessionLabelName.maxLength)
    }

    /// Fix it never types into a terminal blind (#240): a helper once pressed Enter four times into a terminal it had
    /// not read.
    public static let neverBlind = """
        Never press a key in its terminal blind: read the screen first (tmux capture-pane, or the terminal's own text), \
        press one key only when that screen shows the very dialog you answer, and read it again before any further key.
        """

    /// The instruction the fixing Claude gets (owner, 2026-12-02: "Fix it must be more proactive"): which session, what
    /// the app sees and the request it waits on, then the job: get the chat going again. It allows a waiting permission
    /// unless it is one of a short list of risks, never chooses a question or a plan for the user, keeps `neverBlind` and
    /// the project files untouched, and looks again until the chat runs. The Coordinator gets the same words.
    public static func prompt(for session: SessionSummary, machineName: String, remote: Bool, request: String? = nil) -> String {
        let presentation = SessionPresentation(session: session, now: .now)
        let state = presentation.subtitleParts.joined(separator: ": ")
        let place = remote
            ? "It runs on the computer \"\(machineName)\", which the app cannot reach right now; reach it through your tools."
            : "It runs on this computer."
        let shown = request.map { " The request the app shows: \($0)." } ?? ""
        return """
        The Claude Code session "\(session.displayTitle)" (session id \(session.id)) in the folder \(session.cwd) does not go \
        on. \(place) The app shows it as: \(state).\(shown)
        The user tapped Fix it because they want this chat to go on now. Your job is to get it going again: do the work, do \
        not only describe it. Find out why it stopped: its terminal (tmux or Ghostty tab), its process, the last lines of its \
        transcript.
        - A permission dialog waits: check on the screen that it is the dialog of the request the app shows, then allow it. \
        Leave it unanswered only when it would delete or overwrite data outside \(session.cwd), push or publish something, \
        send a message or mail, spend money, or change system or account settings; then say in one line exactly what it asks \
        and why you left it.
        - A question or a plan waits: do not choose for the user; say in one line what it asks.
        - Nothing waits and the process hangs or has ended: say so and take the next safe step to get it running again \
        (interrupt a hung tool call), or tell the user the one tap that resumes it.
        - The same kind of stop will come again (for example its permission mode asks for every command of this kind): say \
        in one line which setting or rule would stop it.
        \(neverBlind) Do not change any project files.
        After you acted, look again and make sure the chat runs. Reply in at most three short lines: what was wrong, what you \
        did, what the user still has to do (or "nothing").
        """
    }

    /// What the request a chat waits on asks, in a few words, for the helper to compare with the screen: the tool and the
    /// start of its command or file, the question, or the dialog. Nil for anything that is no request.
    public static func request(_ activity: Activity) -> String? {
        switch activity {
        case .permission(let permission) where permission.plan != nil:
            return "a plan to approve (\(CardWords.readyToCode))"
        case .permission(let permission):
            let what = permission.summary.isEmpty ? permission.title : permission.summary
            return "a permission for \(permission.tool): \(UTF16Limit.cut(what, to: requestLength))"
        case .question(let question):
            return "a question: \(UTF16Limit.cut(question.text, to: requestLength))"
        case .dialog(let dialog):
            return "a dialog of Claude Code (\(dialog.dialogKind))"
        default:
            return nil
        }
    }

    /// The start of a long command is enough to find its dialog on the screen.
    static let requestLength = 200
}

extension AppModel {
    /// Starts the fixing Claude (see `FixItPlan`) and returns the session to open; nil (with a notice) when nothing answers.
    public func fixIt(_ ref: SessionRef) async -> SessionRef? {
        // A second tap while the first helper starts would start a second helper with the same job.
        guard fixItRuns.begin(ref) else { return nil }
        defer { fixItRuns.end(ref) }
        guard let machine = try? state.machine(id: ref.machineID), let session = machine.sessions.first(where: { $0.id == ref.sessionID }) else { return nil }
        let hub = hubMachineID
        let hubOnline = hub.flatMap { try? state.machine(id: $0) }?.isOnline ?? false
        let plan = FixItPlan.decide(sessionMachineOnline: machine.isOnline, sessionMachine: machine.id, hub: hub, hubOnline: hubOnline, coordinatorEnabled: coordinatorEnabled)
        let feed = feeds.feed(for: ref)
        let request = (feed.pendingRequests + feed.terminalRequests).lazy.compactMap(FixItPlan.request).first
        switch plan {
        case .onMachine(let id):
            let prompt = FixItPlan.prompt(for: session, machineName: machine.endpoint.name, remote: false, request: request)
            let request = NewSessionRequest(cwd: session.cwd, prompt: prompt, worktree: false, model: nil, permissionMode: nil, home: session.home)
            guard let fixing = await newSession(request, on: id) else { return nil }
            // Named after the chat it fixes, so it is found again in the list (its own title would be the long prompt).
            _ = await label(.rename(FixItPlan.name(for: session)), fixing)
            fixHelpers[ref] = FixItWatch(helper: fixing)
            return fixing
        case .onCoordinator(let hubID):
            let prompt = FixItPlan.prompt(for: session, machineName: machine.endpoint.name, remote: true, request: request)
            return await askCoordinator(prompt, on: hubID)
        case .nowhere:
            showNotice(ActionFeedback(text: "Fix it needs \(machine.shownName) or the Coordinator. Neither answers now.", state: .failed), in: .session(ref))
            return nil
        }
    }
}

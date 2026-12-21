import Foundation

/// Where a notice shows. A session's notices live only in that session's feed; everything else lives at the
/// top of the session list. Nothing floats over the whole app.
public enum NoticeScope: Hashable, Sendable {
    case session(SessionRef)
    case list
}

/// How much a call to a machine reports in context.
public enum CallNotice: Sendable {
    /// Nothing in context; a failure the user caused raises the alert.
    case none
    /// Only a failure, as a line in the session's feed (no alert).
    case failure(SessionRef)
    /// "Ending the session...", then done or failed, in the session's feed (no alert).
    case progress(SessionRef)
    /// Only a failure, as a line at the top of the session list (no alert): for actions tapped on a list row.
    case failureInList
    /// Only a failure, in the session's feed and at the top of the list (no alert): for actions that can be tapped
    /// in the chat and on the list (rename, colour, pin, mute).
    case failureEverywhere(SessionRef)

    var scope: NoticeScope? {
        switch self {
        case .none: nil
        case .failure(let ref), .progress(let ref), .failureEverywhere(let ref): .session(ref)
        case .failureInList: .list
        }
    }

    /// The chat the call belongs to, if any.
    var chat: SessionRef? {
        switch self {
        case .none, .failureInList: nil
        case .failure(let ref), .progress(let ref), .failureEverywhere(let ref): ref
        }
    }

    /// Whether a failure is also said on the list, next to its own scope.
    var alsoInList: Bool {
        if case .failureEverywhere = self { true } else { false }
    }

    var showsProgress: Bool {
        if case .progress = self { true } else { false }
    }
}

extension AppModel {
    /// The notices' clock: the system uptime, steady like the clock of the app's spinner.
    static var noticeNow: TimeInterval { ProcessInfo.processInfo.systemUptime }

    /// Shows a notice in its scope, in place of the one there (`NoticeClock`). Done and info notices go away by
    /// themselves; a failure stays until it is dismissed or its session is left; a running one until the next notice
    /// of the same scope replaces it.
    func showNotice(_ notice: ActionFeedback, in scope: NoticeScope) {
        var clock = noticeClocks[scope] ?? NoticeClock()
        clock.show(notice, at: Self.noticeNow)
        noticeClocks[scope] = clock
        if notice.state == .failed { failureSignal += 1 }
        followNotice(in: scope)
    }

    /// Says something short where it happened: on the session list, or in the chat the tap was made in (a copy made in
    /// a chat says so in that chat). A tap that cannot do its work must still answer.
    public func tell(_ text: String, failed: Bool, in scope: NoticeScope = .list, repair: RepairTarget? = nil) {
        showNotice(ActionFeedback(text: text, state: failed ? .failed : .info, repair: repair), in: scope)
    }

    public func dismissNotice(in scope: NoticeScope) {
        noticeClocks[scope] = nil
        followNotice(in: scope)
    }

    /// The user left a session: what was said there is over, unless something still runs.
    public func leaveSession(_ ref: SessionRef) {
        if notices[.session(ref)]?.state != .running { dismissNotice(in: .session(ref)) }
        if stepLogs[ref]?.isRunning != true { stepLogs[ref] = nil }
    }

    /// Puts on screen what the scope's clock says now, and looks again when it changes next.
    func followNotice(in scope: NoticeScope) {
        noticeClears[scope]?.cancel()
        noticeClears[scope] = nil
        let now = Self.noticeNow
        let decision = noticeClocks[scope]?.decision(at: now) ?? NoticeDecision(notice: nil, nextChange: nil)
        if notices[scope] != decision.notice { notices[scope] = decision.notice }
        if decision.notice == nil { noticeClocks[scope] = nil }
        guard let next = decision.nextChange else { return }
        noticeClears[scope] = Task { [weak self] in
            try? await Task.sleep(for: .seconds(max(0, next - now)))
            guard !Task.isCancelled else { return }
            self?.followNotice(in: scope)
        }
    }
}

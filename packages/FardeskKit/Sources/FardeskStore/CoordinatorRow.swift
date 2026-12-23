import FardeskModels
import Foundation

/// The Coordinator's chat as the list shows it: a chat row like every other, above all computers.
public struct CoordinatorRow: Equatable, Sendable {
    public let ref: SessionRef
    /// The chat, for its menu; nil while nothing was said in it: its computer lists it from the first message on.
    public let session: SessionSummary?
    public let value: SessionRowValue
}

extension AppModel {
    /// The first row of the list; nil while there is no computer at all. It is there also when its computer does not
    /// answer or has the Coordinator turned off: then the row says so in place of the last answer.
    public func coordinatorRow(look: SessionRowLook, now: Date) -> CoordinatorRow? {
        guard let access = coordinatorAccess, let machine = CoordinatorPresentation.defaultMachine(in: state.machines) else { return nil }
        let session = coordinatorSession
        var shown = session ?? .emptyCoordinator(at: now)
        shown.label = SessionLabel(name: CoordinatorPresentation.title, color: shown.label.color, pinned: false)
        let value = SessionRowValue(SessionRowInputs(session: shown, on: machine, look: look, now: now))
        let words = access.words ?? (shown.summary.isEmpty && shown.status == .idle ? CoordinatorPresentation.emptyRowText : nil)
        return CoordinatorRow(
            ref: coordinatorRef ?? .pendingCoordinator(on: machine.id), session: session,
            value: words.map { value.saying($0, badge: access == .available ? .yourTurn : .stopped) } ?? value
        )
    }

    /// Nothing was said in the Coordinator's chat yet: its screen shows what it can do instead of an empty feed.
    public var coordinatorIsEmpty: Bool {
        guard let ref = coordinatorRef else { return true }
        let isQuiet = coordinatorSession.map { $0.summary.isEmpty && $0.status == .idle } ?? true
        return isQuiet && outbox.pending(for: ref).isEmpty && feeds.feed(for: ref).activities.isEmpty
    }

    /// The Coordinator's own chat, when its computer has one.
    public var coordinatorSession: SessionSummary? { coordinatorRef.flatMap(sessionOrBrowsed) }
}

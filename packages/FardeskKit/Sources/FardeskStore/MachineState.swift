import FardeskClient
import FardeskModels
import Foundation

public enum ConnectionState: Equatable, Sendable {
    case connecting
    case online
    case offline(lastSeen: Date?)
    /// The machine refused the token (revoked or invalid) or there is none: logging in again is the fix.
    case loggedOut
}

/// Everything the client knows about one machine. Mutated only by the pure `apply` reducer.
public struct MachineState: Equatable, Sendable, Identifiable {
    public let endpoint: MachineEndpoint
    public private(set) var connection: ConnectionState
    public private(set) var machine: Machine?
    public private(set) var sessions: [SessionSummary] {
        didSet {
            optimistic.settle(with: sessions)
            sortSessions(previous: oldValue)
        }
    }
    /// What the user just did to rows on this device, shown before the machine confirmed it.
    public private(set) var optimistic = OptimisticRows()
    private var listOrder = SessionListOrder()
    /// The sessions in list order, kept sorted here so a view body never sorts: not ended, then ended.
    public private(set) var activeSessions: [SessionSummary] = []
    public private(set) var endedSessions: [SessionSummary] = []
    public private(set) var lastSeen: Date?
    /// What the hub last said about this machine (hub mode only); the status text comes from it.
    public private(set) var hubInfo: HubMachine?
    /// When this machine's pushes resume, if they are paused (nil = not paused).
    public private(set) var pausedUntil: Date?
    /// What this device itself found when a request failed (direct mode); the hub's own word wins when there is one.
    public private(set) var directReason: HubReason?
    /// Since when the machine has been "Connecting": after `MachinePresentation.noAnswerAfter` the header says "No answer".
    public private(set) var connectingSince: Date

    public var id: UUID { endpoint.id }

    /// Why the machine is not fully online (STATES.md M2-M7): the hub's reason, else this device's own diagnosis.
    public var reason: HubReason? { hubInfo?.reason ?? directReason }

    public init(endpoint: MachineEndpoint, now: Date = Date()) {
        self.endpoint = endpoint
        connectingSince = now
        connection = .connecting
        machine = nil
        sessions = []
        lastSeen = nil
        hubInfo = nil
        pausedUntil = nil
    }

    /// The rows of the session list: what the daemon lists (it decides what is current) minus the stopped chats
    /// beyond `StoppedChatsLimit`, never the coordinator's own sessions (the Coordinator has its own row).
    public private(set) var listedSessions: [SessionSummary] = []
    /// The stopped chats the daemon lists but the list leaves out (`StoppedChatsLimit`): Older chats shows them.
    public private(set) var cutSessions: [SessionSummary] = []
    /// Counts the changes of the list of row ids (a new row, a gone row, a moved row), never a change inside a row:
    /// a view animates on this one number instead of mapping every id on every body.
    public private(set) var listedChanges = 0

    private mutating func sortSessions(previous: [SessionSummary]) {
        let immediate = listOrder.note(sessions, previous: previous)
        let sorted = SessionOrdering.listOrder(sessions, sortedAt: listOrder.sortedAt)
        activeSessions = sorted.filter { $0.status != .ended }
        endedSessions = sorted.filter { $0.status == .ended }
        // Pinned rows first (any status), then the usual order.
        let pinned = sorted.filter(\.label.pinned)
        let rest = activeSessions + endedSessions
        let candidates = (pinned + rest.filter { !$0.label.pinned })
            .filter { !$0.isCoordinatorSession && !optimistic.removed.contains($0.id) }
        let cut = StoppedChatsLimit.cut(candidates, stoppedAt: listOrder.sortedAt)
        cutSessions = candidates.filter { cut.contains($0.id) }
        let target = candidates.filter { !cut.contains($0.id) }
        listOrder.update(target: target.map(\.id), immediate: immediate)
        rebuildListedSessions()
    }

    /// Chats this app is starting that the computer does not list yet, by chat id (`NewChatListing`): the list shows
    /// them first, newest on top, until the computer lists them.
    public private(set) var newChats: [String: NewChatListing] = [:]

    /// The new chats this app is starting on this computer, as the list shows them.
    public mutating func showNewChats(_ listings: [String: NewChatListing]) {
        guard listings != newChats else { return }
        newChats = listings
        rebuildListedSessions()
    }

    private mutating func rebuildListedSessions() {
        let byID = Dictionary(sessions.map { ($0.id, $0) }, uniquingKeysWith: { $1 })
        let starting = newChats.values.map(\.summary).filter { byID[$0.id] == nil }
            .sorted { ($0.startedAt, $0.id) > ($1.startedAt, $1.id) }
        let rebuilt = starting + listOrder.shown.compactMap { byID[$0] }
        if !rebuilt.lazy.map(\.id).elementsEqual(listedSessions.lazy.map(\.id)) { listedChanges &+= 1 }
        listedSessions = rebuilt
    }

    /// Rows hold their place: only new rows, gone rows and rows that newly need the user (or were pinned) move.
    /// Applies the held moves now (pull to refresh, or back after a pause).
    public mutating func releaseHeldOrder() {
        listOrder.release()
        rebuildListedSessions()
    }

    /// The chats of this computer that need the owner: what the count "N need you" counts AND what the list shows under
    /// "Only chats that need you". Every such chat of an online computer, also one the list leaves out otherwise (a
    /// home or agent the chosen filter hides, a stopped chat under Older chats); not a chat the owner just took out of
    /// the list. One rule for both, so the count never says "some" above an empty list (owner's picture, 2026-12-02).
    public var needsYouSessions: [SessionSummary] {
        guard isOnline else { return [] }
        return SessionOrdering.sorted(sessions.filter { $0.needsYou && !optimistic.removed.contains($0.id) })
    }

    /// True when the Coordinator's own chat is one of them: it is no row of its computer, its row at the end of the
    /// list shows it.
    public var coordinatorNeedsYou: Bool { needsYouSessions.contains(where: \.isCoordinatorSession) }

    /// The rows of this computer in the list: under the scope "needs you" the chats that need the owner whatever
    /// filter is chosen, else the listed chats under the chosen filter.
    public func rows(by filter: ListFilter?, scope: ListScope) -> [SessionSummary] {
        switch scope {
        case .needsYou: needsYouSessions.filter { !$0.isCoordinatorSession }
        case .all: ListFilters.filtered(listedSessions, by: filter)
        }
    }

    /// "Remove from list" was tapped: the row goes now.
    public mutating func removeFromListNow(_ id: String) {
        optimistic.remove(id)
        sortSessions(previous: sessions)
    }

    /// The machine refused the removal: the row is back where it belongs.
    public mutating func putBackInList(_ id: String) {
        optimistic.restore(id)
        sortSessions(previous: sessions)
    }

    /// A name, colour or pin was chosen: the row shows it now. Returns the label it had before (to undo a refusal);
    /// nil for an unknown chat.
    @discardableResult
    public mutating func labelNow(_ request: LabelRequest, id: String) -> SessionLabel? {
        guard let index = sessions.firstIndex(where: { $0.id == id }) else { return nil }
        let label = sessions[index].label
        sessions[index].label = SessionLabel(
            name: request.name ?? label.name, color: request.color ?? label.color, pinned: request.pinned ?? label.pinned,
            image: label.image, nameSource: request.name == nil ? label.nameSource : .user, imageSource: label.imageSource
        )
        return label
    }

    /// `labelNow`, with what undoes it when the machine refuses (`putBackLabel`); nil for an unknown chat.
    public mutating func showLabelNow(_ request: LabelRequest, id: String) -> RowUndo? {
        guard let before = labelNow(request, id: id) else { return nil }
        return { $0.putBackLabel(before, undoing: request, id: id) }
    }

    /// The machine refused `request`: each part it set (name, colour, pin) goes back to `before`, but only while the row
    /// still shows what it set. A change made since (another call, another device) stays (#341).
    public mutating func putBackLabel(_ before: SessionLabel, undoing request: LabelRequest, id: String) {
        guard let index = sessions.firstIndex(where: { $0.id == id }) else { return }
        let shown = sessions[index].label
        let name = request.name.map { $0 == shown.name } ?? false
        let color = request.color.map { $0 == shown.color } ?? false
        let pinned = request.pinned.map { $0 == shown.pinned } ?? false
        sessions[index].label = SessionLabel(
            name: name ? before.name : shown.name, color: color ? before.color : shown.color,
            pinned: pinned ? before.pinned : shown.pinned, image: shown.image,
            nameSource: name ? before.nameSource : shown.nameSource, imageSource: shown.imageSource, emoji: shown.emoji
        )
    }

    /// What undoes an optimistic row change when the machine refuses it (`AppModel.optimistically`).
    public typealias RowUndo = (inout MachineState) -> Void

    /// A mute or a Dismiss was chosen: the row shows the new value of that field now. Returns what undoes it when the
    /// machine refuses: the old value goes back only while the row still shows this one, so a change made since stays.
    /// Nil for an unknown chat.
    public mutating func showNow<Value: Equatable>(_ field: WritableKeyPath<SessionSummary, Value>, _ value: Value, id: String) -> RowUndo? {
        guard let before = sessions.first(where: { $0.id == id })?[keyPath: field] else { return nil }
        set(field, of: id, to: value)
        return { $0.set(field, of: id, to: before, whileShowing: value) }
    }

    private mutating func set<Value: Equatable>(
        _ field: WritableKeyPath<SessionSummary, Value>, of id: String, to value: Value, whileShowing shown: Value? = nil
    ) {
        guard var session = sessions.first(where: { $0.id == id }) else { return }
        if let shown, session[keyPath: field] != shown { return }
        session[keyPath: field] = value
        apply(.session(session))
    }

    /// "End this chat" was tapped: the row says so now.
    public mutating func showEndingNow(_ id: String) {
        optimistic.end(id)
    }

    /// The machine refused to end the chat (or never did): the row shows the machine's own state again.
    public mutating func endingFailed(_ id: String) {
        optimistic.endFailed(id)
    }

    /// Whether this event would change anything a screen shows. An unchanged poll, hello or ping must not wake
    /// the observers: a `ping` only matters when it moves the last-seen time by more than `lastSeenResolution`.
    public func wouldChange(by event: StreamEvent) -> Bool {
        switch event {
        case .hello(let machine, let sessions):
            return self.machine != machine || self.sessions != sessions || connection != .online
        case .session(let session):
            guard let known = sessions.first(where: { $0.id == session.id }) else { return true }
            return known != session && !known.isOnlyTouched(by: session, within: Self.updatedAtResolution)
        case .activity, .unknown:
            return false
        case .ping(let ts):
            return lastSeen.map { ts.timeIntervalSince($0) > Self.lastSeenResolution } ?? true
        }
    }

    public static let lastSeenResolution: TimeInterval = 30
    /// A session event that only moves `updatedAt` by less than this is not a change.
    public static let updatedAtResolution: TimeInterval = lastSeenResolution

    /// Same for the hub's answer about this machine.
    public func wouldChange(by info: HubMachine) -> Bool {
        var copy = self
        copy.apply(hub: info)
        guard copy.connection == connection, let known = hubInfo else { return true }
        return !known.sameDisplay(as: info)
    }

    public var isOnline: Bool { connection == .online }

    /// Activity rows are not machine state: they go to the `FeedStore`, so this reducer ignores them.
    public mutating func apply(_ event: StreamEvent) {
        switch event {
        case .hello(let machine, let sessions):
            self.machine = machine
            self.sessions = sessions
            connection = .online
            directReason = nil
        case .session(let session):
            upsert(session)
        case .activity, .unknown:
            break
        case .ping(let ts):
            lastSeen = ts
        }
    }

    public mutating func markConnecting(now: Date = Date()) {
        if connection != .connecting { connectingSince = now }
        connection = .connecting
    }

    /// Keeps the cached sessions; remembers when the machine was last heard from.
    public mutating func markOffline(now: Date) {
        switch connection {
        case .online: connection = .offline(lastSeen: lastSeen ?? now)
        case .connecting: connection = .offline(lastSeen: lastSeen)
        case .offline, .loggedOut: break
        }
    }

    /// A refused or missing token shows as logged out; any other failure as offline, with the reason this device sees
    /// (`HubReason`): the first time-out of an online machine only makes it "slow", the second one offline.
    public mutating func markFailed(by error: any Error, now: Date) {
        if error.meansLoggedOut {
            directReason = .refused
            connection = .loggedOut
            return
        }
        let seen = DirectDiagnosis.reason(of: error)
        if connection == .online, DirectDiagnosis.isTimeout(error), directReason != .slow {
            directReason = .slow
            return
        }
        directReason = seen
        markOffline(now: now)
    }

    /// The hub is the authority on whether a machine is online: its answer sets the connection.
    /// An offline machine keeps its cached sessions and shows the hub's problem text.
    public mutating func apply(hub info: HubMachine) {
        hubInfo = info
        directReason = nil
        if let seen = info.lastSeen { lastSeen = seen }
        if info.online {
            if connection != .online { connection = machine == nil ? .connecting : .online }
        } else {
            connection = .offline(lastSeen: info.lastSeen ?? lastSeen)
        }
    }

    /// A call answered `machine_offline`: offline, quietly, with the hub's sentence as the problem.
    /// The time shown is the hub's last contact with the machine, never this device's own clock.
    public mutating func markOffline(problem: String, now: Date) {
        let hubSeen = hubInfo?.lastSeen
        markOffline(now: now)
        if let hubSeen, case .offline = connection { connection = .offline(lastSeen: hubSeen) }
        hubInfo = HubMachine(name: endpoint.name, online: false, lastSeen: hubSeen ?? lastSeen, problem: problem, reason: hubInfo?.online == false ? hubInfo?.reason : nil)
    }

    public mutating func setPause(_ until: Date?) {
        pausedUntil = until
    }

    /// What people call this machine: its display name when it has one (feature "machine-display-name"), else its configured
    /// name. The configured name (`endpoint.name`) stays the identity: lookups, routes and the saved order use it.
    public var shownName: String {
        if let machine { return machine.displayName ?? endpoint.name }
        return hubInfo?.displayName ?? endpoint.name
    }

    /// Shows the machine facts a call answered (a rename), until the next `hello` brings the machine's own.
    public mutating func setMachine(_ machine: Machine) {
        self.machine = machine
    }

    /// Shows the health a repair answered, until the next `hello` brings the machine's own.
    public mutating func setHealth(_ health: MachineHealth) {
        machine = machine?.withHealth(health)
    }

    private mutating func upsert(_ session: SessionSummary) {
        guard let index = sessions.firstIndex(where: { $0.id == session.id }) else {
            sessions.append(session)
            return
        }
        sessions[index] = session.withStallChecked(after: sessions[index])
    }

    /// What survives a restart: the last known machine and sessions, without activity feeds.
    public var snapshot: MachineSnapshot {
        MachineSnapshot(machineID: id, machine: machine, sessions: sessions, lastSeen: lastSeen)
    }

    /// Shows the last known state as offline until the live connection delivers a hello.
    public mutating func restore(_ snapshot: MachineSnapshot) {
        machine = snapshot.machine
        sessions = snapshot.sessions
        lastSeen = snapshot.lastSeen
        connection = .offline(lastSeen: snapshot.lastSeen)
    }
}

public struct MachineSnapshot: Codable, Equatable, Sendable {
    public let machineID: UUID
    public let machine: Machine?
    public let sessions: [SessionSummary]
    public let lastSeen: Date?
}

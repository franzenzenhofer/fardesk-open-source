import FardeskModels
import Foundation
import Observation

/// The observable holder of one session's feed. A view that reads `feed` is woken only when this session's feed
/// really changed, never by activity of another session and never by the session list.
@MainActor
@Observable
public final class FeedBox {
    @ObservationIgnored private var stored = SessionFeed()

    /// Read by a screen: it is woken when the feed changes. Written in place by `change`, which wakes it only when a
    /// mutation really changed something.
    public internal(set) var feed: SessionFeed {
        get {
            FeedDrawGuard.reading("the feed")
            access(keyPath: \.feed)
            return stored
        }
        set {
            withMutation(keyPath: \.feed) { stored = newValue }
            revision += 1
            load = load.adding(.open)
            refreshOwnAnswer()
        }
    }

    /// The loads that changed the feed since the renderer last took them, merged (`FeedLoadRequest`). A feed put in
    /// place as a whole (a cache restored, a reload) is an open.
    @ObservationIgnored private var load: FeedLoadRequest?

    /// The loads since the last call, merged; nil when the feed did not change since.
    public func takeLoad() -> FeedLoadRequest? {
        defer { load = nil }
        return load
    }

    /// The card that waits for the owner's own answer (`OwnAnswer.target`), kept next to the feed. The composer reads
    /// this and not `feed`, so a streamed row does not rebuild it; it is written only when the target is another one.
    public private(set) var ownAnswer: OwnAnswer?

    /// Counts every change of the feed. The chat screen watches it (not the rows) to measure "event to row".
    public private(set) var revision = 0

    /// True while a chat screen shows this feed; only then does a streamed row start an "event to row" measurement.
    @ObservationIgnored public var isOnScreen = false {
        didSet { if !isOnScreen { streamedAt = nil } }
    }
    /// When the oldest streamed row not drawn yet arrived.
    @ObservationIgnored private var streamedAt: Date?
    /// The revision that row brought: a render of an older revision has not drawn it yet.
    @ObservationIgnored private var streamedRevision = 0

    nonisolated init() {}

    /// Mutates the feed where it lives, so a streamed row copies none of the rows already held, and wakes the
    /// observers only when `mutation` says it changed something.
    /// `request` is the kind of load the change is.
    func change(_ request: FeedLoadRequest, _ mutation: (inout SessionFeed) -> Bool) -> Bool {
        guard mutation(&stored) else { return false }
        withMutation(keyPath: \.feed) {}
        revision += 1
        load = load.adding(request)
        refreshOwnAnswer()
        return true
    }

    /// A row from the live stream changed this feed at `now`. The oldest one not drawn yet is kept.
    func noteStreamed(at now: Date) {
        guard isOnScreen, streamedAt == nil else { return }
        streamedAt = now
        streamedRevision = revision
        ChatSignposts.beginUnlessRunning(.eventToRow)
    }

    /// True while a streamed row waits to be drawn: only then is a frame worth waiting for.
    public var waitsForDraw: Bool { streamedAt != nil }

    /// True while a streamed row waits and the rows of `revision` hold it: their frame ends the wait.
    public func waitsForDraw(of revision: Int) -> Bool {
        waitsForDraw && revision >= streamedRevision
    }

    /// The screen drew the feed: how long the oldest streamed row waited for that, once (nil when none waited).
    public func takeStreamed(drawnAt now: Date) -> TimeInterval? {
        guard let streamedAt else { return nil }
        self.streamedAt = nil
        ChatSignposts.end(.eventToRow)
        return now.timeIntervalSince(streamedAt)
    }

    private func refreshOwnAnswer() {
        let target = OwnAnswer.target(in: stored)
        if target != ownAnswer { ownAnswer = target }
    }
}

/// Every session's feed, kept outside `AppState` so a stream of activity rows does not touch what the session list reads.
/// The dictionary itself is not observed: only a `FeedBox` is, by the one screen that shows that session.
@MainActor
public final class FeedStore {
    /// How many chats besides the open one keep their rows in memory; older ones come back from the disk cache.
    public static let recentChatLimit = 8

    private var boxes: [SessionRef: FeedBox] = [:]
    /// The opened chats, least recently opened first.
    private var openedOrder: [SessionRef] = []

    public init() {}

    /// How many chats hold a feed in memory.
    public var boxCount: Int { boxes.count }

    /// Notes that a chat was opened now.
    func markOpened(_ ref: SessionRef) {
        openedOrder.removeAll { $0 == ref }
        openedOrder.append(ref)
    }

    /// The chats opened in this run and still in memory, least recently opened first.
    var openedChats: [SessionRef] { openedOrder }

    /// The opened chats beyond the open one and the most recent `recentChatLimit`.
    func evictionCandidates() -> [SessionRef] {
        Array(openedOrder.dropLast(Self.recentChatLimit + 1))
    }

    /// Drops these chats' rows from memory. Whatever is not yet on disk must be written before.
    func evict(_ refs: [SessionRef]) {
        for ref in refs { boxes[ref] = nil }
        openedOrder.removeAll { refs.contains($0) }
    }

    /// The box of a session (created empty on first use).
    public func box(for ref: SessionRef) -> FeedBox {
        if let known = boxes[ref] { return known }
        let created = FeedBox()
        boxes[ref] = created
        return created
    }

    public func feed(for ref: SessionRef) -> SessionFeed {
        boxes[ref]?.feed ?? SessionFeed()
    }

    /// Applies one activity; true when the feed changed (an identical row changes nothing and wakes nobody).
    @discardableResult
    public func upsert(_ activity: Activity, for ref: SessionRef) -> Bool {
        change(ref, .samePlace([activity.id])) { $0.upsert(activity) }
    }

    /// Puts a cached feed in place, unless the session already shows rows.
    @discardableResult
    public func restore(_ snapshot: FeedSnapshot, for ref: SessionRef) -> Bool {
        guard feed(for: ref).activities.isEmpty else { return false }
        box(for: ref).feed = SessionFeed(snapshot: snapshot)
        return true
    }

    /// Folds the newest page into the rows already shown. `load`: a chat opened (`.open`) or the newest page read again.
    @discardableResult
    public func refresh(with page: ActivityPage, for ref: SessionRef, as load: FeedLoadRequest = .newest) -> Bool {
        change(ref, load) { $0.refresh(with: page) }
    }

    /// Adds only the rows of a page that is older than what the stream delivered meanwhile.
    @discardableResult
    public func fillIn(from page: ActivityPage, for ref: SessionRef, as load: FeedLoadRequest = .newest) -> Bool {
        change(ref, load) { $0.fillIn(from: page) }
    }

    /// Adds an older page in front of the session's rows.
    @discardableResult
    public func prepend(page: ActivityPage, to ref: SessionRef) -> Bool {
        change(ref, .older) { $0.prepend(page: page) }
    }

    public func removeAll() {
        boxes = [:]
        openedOrder = []
    }

    /// Forget-machine: the rows of every chat of that machine leave memory.
    func removeAll(on machineID: UUID) {
        boxes = boxes.filter { $0.key.machineID != machineID }
        openedOrder.removeAll { $0.machineID == machineID }
    }

    /// Empties one session's rows (Reload chat); the box stays, so the open screen shows the fresh page in place.
    public func clear(_ ref: SessionRef) {
        boxes[ref]?.feed = SessionFeed()
    }

    /// Marks a request as answered at once (the card leaves before the machine confirms it).
    @discardableResult
    public func markAnswered(_ requestID: String, for ref: SessionRef) -> Bool {
        change(ref, .samePlace([requestID])) { $0.markAnswered(requestID) }
    }

    /// The machine refused the answer: the card is back.
    @discardableResult
    public func unmarkAnswered(_ requestID: String, for ref: SessionRef) -> Bool {
        change(ref, .samePlace([requestID])) { $0.unmarkAnswered(requestID) }
    }

    private func change(_ ref: SessionRef, _ load: FeedLoadRequest, _ mutation: (inout SessionFeed) -> Bool) -> Bool {
        box(for: ref).change(load, mutation)
    }
}

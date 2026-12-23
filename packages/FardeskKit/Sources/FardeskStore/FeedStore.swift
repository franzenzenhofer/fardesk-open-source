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
            holdsHistory = true
            withMutation(keyPath: \.feed) { stored = newValue }
            revision += 1
            load = load.adding(.open)
            refreshOwnAnswer()
        }
    }

    /// False while only the live stream has filled the feed: the rows of the cache file and the machine's pages are not
    /// in it (#460).
    @ObservationIgnored private(set) var holdsHistory = false

    /// A request in the feed still waits for the owner.
    var hasOpenRequest: Bool { !stored.pendingRequests.isEmpty || !stored.terminalRequests.isEmpty }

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

    /// The own words of the card `ownAnswer` answers, kept next to the target (never read from the feed by the composer)
    /// so the line above the field can name the exact card the typed answer goes to (#546).
    public private(set) var ownAnswerLabel: String?

    /// The request id the owner chose by tapping a card's own-answer choice ("Chat about this" or "Tell Claude what to
    /// change"). nil until a card is chosen. It is keyed on the id, so it survives feed reordering; while its request is
    /// gone from the feed, the composer answers nothing and asks the owner where the text should go (#546).
    public private(set) var chosenRequestID: String?

    /// The owner wants the typed text to leave as a separate message, not as any open card's answer. A card open
    /// elsewhere must never pull it back as the target of its own accord.
    public private(set) var sendsAsMessage = false

    /// The composer answers the card the owner chose, but that card is no longer waiting: the text must not go anywhere
    /// of its own accord, neither to a different request nor to the ordinary chat (#546).
    public var chosenCardEnded: Bool {
        chosenRequestID != nil && !sendsAsMessage && ownAnswer == nil
    }

    /// The owner tapped a card's own-answer choice: the composer now answers exactly that request, not whichever one is first.
    public func chooseCard(requestID: String?) {
        sendsAsMessage = false
        guard requestID != chosenRequestID else {
            refreshOwnAnswer()
            return
        }
        chosenRequestID = requestID
        refreshOwnAnswer()
    }

    /// The owner wants the typed text to be a separate message, not the answer of any card (#546, #549).
    public func sendAsMessage() {
        guard !sendsAsMessage else { return }
        sendsAsMessage = true
        refreshOwnAnswer()
    }

    /// The answer of the chosen card went out (or the choice is spent): back to plain auto-targeting for the next card.
    func clearChosenCard() {
        chosenRequestID = nil
        sendsAsMessage = false
        refreshOwnAnswer()
    }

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
        if request.kind != .samePlace { holdsHistory = true }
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
        let target = sendsAsMessage ? nil : OwnAnswer.target(in: stored, chosenRequestID: chosenRequestID)
        let label = target.flatMap { OwnAnswer.label(for: $0.requestID, in: stored) }
        if target != ownAnswer { ownAnswer = target }
        if label != ownAnswerLabel { ownAnswerLabel = label }
    }
}

/// Every session's feed, kept outside `AppState` so a stream of activity rows does not touch what the session list reads.
/// The dictionary itself is not observed: only a `FeedBox` is, by the one screen that shows that session.
@MainActor
public final class FeedStore {
    /// How many chats besides the open one keep their rows in memory; older ones come back from the disk cache.
    public static let recentChatLimit = 8
    /// How many chats never opened keep the rows the live stream brought them; older ones are on disk (#460).
    public static let streamedChatLimit = 8

    private var boxes: [SessionRef: FeedBox] = [:]
    /// The opened chats, least recently opened first.
    private var openedOrder: [SessionRef] = []
    /// The chats only the live stream fills, the one with the oldest row first.
    private var streamedOrder: [SessionRef] = []

    public init() {}

    /// How many chats hold a feed in memory.
    public var boxCount: Int { boxes.count }

    /// Notes that a chat was opened now.
    func markOpened(_ ref: SessionRef) {
        openedOrder.removeAll { $0 == ref }
        openedOrder.append(ref)
        streamedOrder.removeAll { $0 == ref }
    }

    /// The chats opened in this run and still in memory, least recently opened first.
    var openedChats: [SessionRef] { openedOrder }

    /// The opened chats beyond the open one and the most recent `recentChatLimit`.
    func evictionCandidates() -> [SessionRef] {
        Array(openedOrder.dropLast(Self.recentChatLimit + 1))
    }

    /// The never opened chats beyond `streamedChatLimit`, never one on screen; those with an open request go last.
    func streamedEvictionCandidates() -> [SessionRef] {
        let excess = streamedOrder.count - Self.streamedChatLimit
        guard excess > 0 else { return [] }
        let hidden = streamedOrder.filter { boxes[$0]?.isOnScreen != true }
        let waiting = hidden.filter { boxes[$0]?.hasOpenRequest == true }
        return Array((hidden.filter { !waiting.contains($0) } + waiting).prefix(excess))
    }

    /// Drops these chats' rows from memory. Whatever is not yet on disk must be written before.
    func evict(_ refs: [SessionRef]) {
        for ref in refs { boxes[ref] = nil }
        openedOrder.removeAll { refs.contains($0) }
        streamedOrder.removeAll { refs.contains($0) }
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
        if !openedOrder.contains(ref) {
            streamedOrder.removeAll { $0 == ref }
            streamedOrder.append(ref)
        }
        return change(ref, .samePlace([activity.id])) { $0.upsert(activity) }
    }

    /// Whether the chat shows rows from its cache file or its machine, not only what the stream brought.
    func showsHistory(_ ref: SessionRef) -> Bool {
        boxes[ref].map { $0.holdsHistory && !$0.feed.activities.isEmpty } ?? false
    }

    /// Puts a cached feed in place, unless the session already shows its history; rows only the stream brought stay
    /// on top of the cached ones.
    @discardableResult
    public func restore(_ snapshot: FeedSnapshot, for ref: SessionRef) -> Bool {
        guard !showsHistory(ref) else { return false }
        box(for: ref).feed = SessionFeed(snapshot: snapshot, adding: feed(for: ref).activities)
        return true
    }

    /// A chat that goes on on another computer keeps its rows there, unless that one already shows the chat's history.
    func goOn(with ref: SessionRef) {
        guard !showsHistory(ref) else { return }
        let same = boxes.keys.filter { $0.sessionID == ref.sessionID && $0.machineID != ref.machineID && showsHistory($0) }
        guard let old = openedOrder.last(where: same.contains) ?? same.first else { return }
        box(for: ref).feed = feed(for: old)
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
        streamedOrder = []
    }

    /// Forget-machine: the rows of every chat of that machine leave memory.
    func removeAll(on machineID: UUID) {
        boxes = boxes.filter { $0.key.machineID != machineID }
        openedOrder.removeAll { $0.machineID == machineID }
        streamedOrder.removeAll { $0.machineID == machineID }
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

    /// The owner tapped a card's own-answer choice: the composer answers exactly that request from now on.
    public func chooseCard(requestID: String?, for ref: SessionRef) {
        box(for: ref).chooseCard(requestID: requestID)
    }

    /// The owner wants the typed text to leave as a separate message, not as any open card's answer.
    public func sendAsMessage(for ref: SessionRef) {
        box(for: ref).sendAsMessage()
    }

    /// The answer of the chosen card went out: the choice is spent and the composer auto-targets the next card again.
    func clearChosenCard(for ref: SessionRef) {
        box(for: ref).clearChosenCard()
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

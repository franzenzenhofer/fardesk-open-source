import FardeskModels

/// The activities of one session in chronological order, with paging state for older rows.
/// A feed as the offline cache stores it.
public struct FeedSnapshot: Codable, Equatable, Sendable {
    public static let cachedRows = 200

    public let activities: [Activity]
    public let nextBefore: String?
}

private extension Activity {
    /// Drawn in the feed itself; an open request is shown by its card instead.
    var isShown: Bool { !isPendingRequest && !isTerminalRequest }
}

public struct SessionFeed: Equatable, Sendable {
    public private(set) var activities: [Activity] = []
    /// The feed without pending request rows (they are shown in the card instead). Kept up to date when the activities change.
    public private(set) var rows: [Activity] = []
    /// Pending permissions and questions, oldest first: the sticky card shows these.
    public private(set) var pendingRequests: [Activity] = []
    /// Requests handed off to the terminal ("waiting at the computer"), oldest first: shown as a card without Allow/Deny unless typable.
    public private(set) var terminalRequests: [Activity] = []
    /// The feed as the screen draws it (pending requests left out, tool rows grouped), computed when the rows change, not in a view body.
    public private(set) var blocks: [FeedBlock] = []
    /// Which blocks each change rebuilt, so the row builder rebuilds only those.
    public private(set) var blockEdits = FeedBlockEdits()
    /// Cursor for the next older page (`nextBefore` of the last loaded page); nil when everything is loaded.
    public private(set) var nextBefore: String?

    public init() {}

    public init(page: ActivityPage) {
        prepend(page: page)
    }

    public init(snapshot: FeedSnapshot) {
        activities = snapshot.activities
        nextBefore = snapshot.nextBefore
        rebuildDerived()
    }

    /// The ids of `activities`, so "is this row new" is a lookup, not a scan of the whole feed.
    private var ids: Set<String> = []

    /// The settled request rows that name their tool call (#249), by that call: a transcript row finds its request row
    /// without a walk through the feed.
    private var requestsByCall: [String: String] = [:]

    /// Requests the user just answered on this device: their cards are gone before the machine confirms it.
    private var answered: Set<String> = []

    /// A request was answered here and the machine has not confirmed it yet (its card is hidden meanwhile).
    public var hasAnsweredRequests: Bool { !answered.isEmpty }

    public static func == (lhs: SessionFeed, rhs: SessionFeed) -> Bool {
        lhs.nextBefore == rhs.nextBefore && lhs.answered == rhs.answered && lhs.activities == rhs.activities
    }

    public var oldestID: String? { activities.first?.id }

    public var canLoadMore: Bool { nextBefore != nil }

    /// Replaces the activity with the same id in place, otherwise inserts by timestamp (ties after existing).
    /// False (and nothing done) when the feed already holds exactly this activity.
    @discardableResult
    public mutating func upsert(_ activity: Activity) -> Bool {
        let settled = settleAnswer(by: activity)
        // One row per request (#249): a settled request row whose call has its transcript row here gives that row its
        // choice and goes; a transcript row takes the choice of its settled request row, which goes.
        if let call = activity.settledCall, ids.contains(call), let row = activities.last(where: { $0.id == call }) {
            let dropped = remove(activity.id)
            return replace(row.taking(answerOf: activity)) || dropped || settled
        }
        var activity = activity
        var dropped = false
        if let requestID = requestsByCall[activity.id], let request = activities.last(where: { $0.id == requestID }) {
            activity = activity.taking(answerOf: request)
            dropped = remove(request.id)
        }
        guard ids.contains(activity.id) else {
            insert(activity)
            return true
        }
        return replace(activity) || dropped || settled
    }

    /// Takes the row with this id out of the feed. False when it holds none.
    private mutating func remove(_ id: String) -> Bool {
        guard ids.contains(id) else { return false }
        activities.removeAll { $0.id == id }
        rebuildDerived()
        return true
    }

    /// The user answered this request on this device: its card leaves now. False when it was marked already.
    @discardableResult
    public mutating func markAnswered(_ requestID: String) -> Bool {
        guard answered.insert(requestID).inserted else { return false }
        pendingRequests.removeAll { $0.requestID == requestID }
        terminalRequests.removeAll { $0.requestID == requestID }
        return true
    }

    /// The machine refused the answer: the card is back. False when the request was not marked.
    @discardableResult
    public mutating func unmarkAnswered(_ requestID: String) -> Bool {
        guard answered.remove(requestID) != nil else { return false }
        rebuildRequestLists()
        return true
    }

    /// A row for an answered request that is no longer open is the machine's own word: the mark has done its job.
    private mutating func settleAnswer(by activity: Activity) -> Bool {
        guard !answered.isEmpty, let requestID = activity.requestID, !activity.isPendingRequest, !activity.isTerminalRequest else { return false }
        return answered.remove(requestID) != nil
    }

    private func isAnswered(_ activity: Activity) -> Bool {
        !answered.isEmpty && (activity.requestID.map(answered.contains) ?? false)
    }

    /// What survives a restart: the newest rows and the cursor for the ones before them.
    public func snapshot(limit: Int = FeedSnapshot.cachedRows) -> FeedSnapshot {
        guard activities.count > limit else { return FeedSnapshot(activities: activities, nextBefore: nextBefore) }
        let kept = Array(activities.suffix(limit))
        return FeedSnapshot(activities: kept, nextBefore: kept.first?.id)
    }

    /// Folds the newest page into a feed that already shows cached rows: a page that overlaps the
    /// rows is merged in (changed rows replaced, new ones added, the derived data updated only from the first change
    /// on), anything else replaces them. True when the feed changed.
    @discardableResult
    public mutating func refresh(with page: ActivityPage) -> Bool {
        guard page.items.contains(where: { ids.contains($0.id) }) else {
            var replaced = SessionFeed(page: page)
            replaced.keepAnswers(of: self)
            guard replaced != self else { return false }
            self = replaced
            return true
        }
        var changed = dropClosedRequests(listedIn: page)
        if dropVanishedRows(listedIn: page) { changed = true }
        for item in page.items where upsert(item) { changed = true }
        return changed
    }

    /// The newest page holds every row of the machine from its oldest row on. A cached row newer than that and not
    /// listed is gone there: a lookup that was still running when it arrived joined the run before it once its result
    /// came, and no event names the id that left (DCA-4). Open requests come after the rows whatever their time, so
    /// they do not set the bound; `dropClosedRequests` handles them.
    private mutating func dropVanishedRows(listedIn page: ActivityPage) -> Bool {
        let settled = page.items.filter(\.isShown)
        guard let oldest = settled.map(\.timestamp).min() else { return false }
        let listed = Set(page.items.map(\.id))
        let vanished = Set(activities.filter { $0.isShown && $0.timestamp > oldest && !listed.contains($0.id) }.map(\.id))
        guard !vanished.isEmpty else { return false }
        activities.removeAll { vanished.contains($0.id) }
        rebuildDerived()
        return true
    }

    /// A page that was read before newer rows reached the feed over the stream: what the feed holds is the newer word and
    /// stays (an answered request card must not come back), so only the rows it does not hold yet are added, and the
    /// paging cursor is taken when the feed has no row older than the page. True when the feed changed.
    @discardableResult
    public mutating func fillIn(from page: ActivityPage) -> Bool {
        var changed = false
        for item in page.items where !ids.contains(item.id) {
            if upsert(item) { changed = true }
        }
        guard nextBefore == nil, let cursor = page.nextBefore, holdsNothingOlder(than: page) else { return changed }
        nextBefore = cursor
        return true
    }

    private func holdsNothingOlder(than page: ActivityPage) -> Bool {
        guard let oldest = page.items.map(\.timestamp).min() else { return false }
        return activities.first.map { $0.timestamp >= oldest } ?? true
    }

    /// The daemon lists every open request (pending or at the computer) on the newest page and leaves out the ones
    /// that were answered, expired or dropped. A cached open request the newest page no longer lists is closed:
    /// it goes, so no card asks for something nothing waits on any more.
    private mutating func dropClosedRequests(listedIn page: ActivityPage) -> Bool {
        let listed = Set(page.items.map(\.id))
        let open = activities.filter { $0.isPendingRequest || $0.isTerminalRequest }
        let closed = Set(open.map(\.id)).subtracting(listed)
        guard !closed.isEmpty else { return false }
        answered.subtract(open.filter { closed.contains($0.id) }.compactMap(\.requestID))
        activities.removeAll { closed.contains($0.id) }
        ids.subtract(closed)
        rebuildRequestLists()
        return true
    }

    /// Adds an older page in front, skipping ids already present, and moves the paging cursor.
    /// True when the feed changed.
    @discardableResult
    public mutating func prepend(page: ActivityPage) -> Bool {
        var seen = ids
        let fresh = page.items.filter { seen.insert($0.id).inserted }
        guard !fresh.isEmpty || nextBefore != page.nextBefore else { return false }
        activities = fresh + activities
        nextBefore = page.nextBefore
        if !fresh.isEmpty { rebuildDerived() }
        return true
    }

    /// A row the feed does not hold yet: put in by timestamp, the derived data updated from there to the end.
    private mutating func insert(_ activity: Activity) {
        let index = activities.lastIndex { $0.timestamp <= activity.timestamp }.map { $0 + 1 } ?? 0
        let shownAfter = activities[index...].count { $0.isShown }
        activities.insert(activity, at: index)
        ids.insert(activity.id)
        if let call = activity.settledCall { requestsByCall[call] = activity.id }
        guard activity.isShown else { return rebuildRequestLists() }
        let position = rows.count - shownAfter
        rows.insert(activity, at: position)
        regroup(from: position, rowsBefore: rows.count - 1)
    }

    /// A row the feed holds: replaced in place when it differs.
    private mutating func replace(_ activity: Activity) -> Bool {
        guard let index = activities.lastIndex(where: { $0.id == activity.id }), activities[index] != activity else { return false }
        let old = activities[index]
        activities[index] = activity
        if let call = old.settledCall { requestsByCall[call] = nil }
        if let call = activity.settledCall { requestsByCall[call] = activity.id }
        guard old.isShown || activity.isShown else {
            rebuildRequestLists()
            return true
        }
        guard old.isShown, activity.isShown, let position = rows.lastIndex(where: { $0.id == activity.id }) else {
            rebuildDerived()
            return true
        }
        rows[position] = activity
        regroup(from: position, rowsBefore: rows.count)
        return true
    }

    /// Rebuilds the blocks from the one that holds the row before `position` to the end. A change near the end of a
    /// long feed costs the rows after it, not the whole feed. `rowsBefore` is how many rows the blocks cover now.
    private mutating func regroup(from position: Int, rowsBefore: Int) {
        let target = max(position - 1, 0)
        var start = rowsBefore
        var kept = blocks.count
        while kept > 0, start > target {
            kept -= 1
            start -= blocks[kept].rowCount
        }
        blocks.removeSubrange(kept...)
        blocks += FeedBlock.group(Array(rows[start...]))
        blockEdits.changed(from: kept)
    }

    private mutating func keepAnswers(of old: SessionFeed) {
        answered = old.answered
        rebuildRequestLists()
    }

    private mutating func rebuildRequestLists() {
        pendingRequests = activities.filter { $0.isPendingRequest && !isAnswered($0) }
        terminalRequests = activities.filter { $0.isTerminalRequest && !isAnswered($0) }
    }

    private mutating func rebuildDerived() {
        activities = Activity.oneRowPerRequest(activities)
        ids = Set(activities.map(\.id))
        requestsByCall = Dictionary(activities.compactMap { row in row.settledCall.map { ($0, row.id) } }) { _, newer in newer }
        var shown: [Activity] = []
        var pending: [Activity] = []
        var atComputer: [Activity] = []
        shown.reserveCapacity(activities.count)
        for activity in activities {
            if activity.isPendingRequest {
                if !isAnswered(activity) { pending.append(activity) }
            } else if activity.isTerminalRequest {
                if !isAnswered(activity) { atComputer.append(activity) }
            } else {
                shown.append(activity)
            }
        }
        rows = shown
        pendingRequests = pending
        terminalRequests = atComputer
        blocks = FeedBlock.group(shown)
        blockEdits.changed(from: 0)
    }
}

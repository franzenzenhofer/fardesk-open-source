import Foundation

/// The gate in front of the feed (chat feel spec 1.9): a finished render lands when the owner's hand is free, and
/// waits while it is busy (`FeedHold`: the keyboard moving, a menu open, a drag, a row fading in, and for older rows
/// the owner's own scroll). Pure: the renderer asks it, and the events of the app open and close it.
///
/// - While a reason holds, a render is held instead of shown; a newer one replaces it (the newest wins), and the
///   loads it answers are merged, because the render that lands is the first to show them.
/// - It lands the moment the last reason ends: on that event, not on a retry.
/// - The owner's scroll holds only a render that puts older rows above (`FeedLoadRequest.putsRowsAbove`, also when an
///   older load was merged into a newer render): such rows land when the feed rests, never under the finger, so the
///   row being read is kept from a still screen (`FeedScrollMemory`). Rows at the end land during a scroll as before.
/// - Two things are never held: the owner's own message that he just sent, and a request that needs him (a new
///   permission or question card). They land at once, with everything held before them.
/// - No hold lasts longer than `maxHold`: the renderer wakes once when it passes (`due`), lands the render and forgets
///   every reason that was holding since before it, as an end event that was missed. A reason that began later holds
///   again. So a lost event costs one second once, never a hidden row. The scroll is the exception: its end (the feed
///   at rest) is never missed, and older rows must not land under the finger, so they wait for it.
struct FeedLanding {
    /// The longest a render waits, in seconds.
    static let maxHold = 1.0

    /// The reasons that hold, with the time each began.
    private(set) var holds: [FeedHold: Date] = [:]
    /// The newest render that waits; nil when none does.
    private(set) var held: FeedRender?
    /// When the waiting began (the first render held since the last landing).
    private(set) var heldSince: Date?

    var isHolding: Bool { !holds.isEmpty }

    /// `new` is ready, over `shown` (what the feed draws): the render to show now, or nil when it waits.
    mutating func offer(_ new: FeedRender, over shown: FeedRender?, now: Date) -> FeedRender? {
        let merged = held.map { new.answering($0.load) } ?? new
        guard waits(merged), let shown, !Self.mustLand(merged, over: shown) else { return take(merged) }
        held = merged
        if heldSince == nil { heldSince = now }
        return nil
    }

    mutating func began(_ hold: FeedHold, at now: Date) {
        if holds[hold] == nil { holds[hold] = now }
    }

    /// `hold` ended: the held render, when no reason that is left holds it.
    mutating func ended(_ hold: FeedHold) -> FeedRender? {
        guard holds.removeValue(forKey: hold) != nil, let held, !waits(held) else { return nil }
        return take(held)
    }

    /// The longest wait passed (the renderer's one wake-up after `maxHold`): the held render lands, and every reason
    /// that was holding since before it is forgotten. Older rows during the owner's scroll go on waiting for its end.
    mutating func due() -> FeedRender? {
        guard let held, let heldSince else { return nil }
        holds = holds.filter { $0.value > heldSince || $0.key.kind == .scroll }
        if scrollHolds(held) { return nil }
        return take(held)
    }

    /// The view is gone: nothing waits and nothing holds.
    mutating func reset() {
        holds = [:]
        held = nil
        heldSince = nil
    }

    /// A reason that is on holds `render`: any of them, except that the scroll holds only older rows above.
    private func waits(_ render: FeedRender) -> Bool {
        holds.keys.contains { $0.kind != .scroll } || scrollHolds(render)
    }

    private func scrollHolds(_ render: FeedRender) -> Bool {
        holds[.scroll] != nil && render.load.putsRowsAbove
    }

    private mutating func take(_ render: FeedRender) -> FeedRender {
        held = nil
        heldSince = nil
        return render
    }

    /// A render the owner waits for himself: it adds a message of his to the outbox, or a request he must answer.
    /// A blank feed has nothing to collide with.
    static func mustLand(_ new: FeedRender, over shown: FeedRender) -> Bool {
        if shown.isBlank { return true }
        if !new.outbox.messageIDs.isSubset(of: shown.outbox.messageIDs) { return true }
        let asked = Set(shown.requests.pending.map(\.id))
        return new.requests.pending.contains { !asked.contains($0.id) }
    }
}

extension FeedRender {
    /// This render, answering `earlier` too: a render held before it never showed, so this one is the first to.
    func answering(_ earlier: FeedLoadRequest) -> FeedRender {
        var render = self
        render.load = earlier.merged(with: load)
        return render
    }
}

extension FeedLoadRequest {
    /// The load puts older rows above what the owner reads: the row being read is anchored from the top
    /// (`FeedAnchor.edge`), and the owner's scroll holds it until the feed rests.
    public var putsRowsAbove: Bool { FeedAnchor.edge(for: self) == .top }
}

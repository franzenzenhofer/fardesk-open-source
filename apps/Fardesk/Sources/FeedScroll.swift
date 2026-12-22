import FardeskModels
import FardeskStore
import SwiftUI

/// The feed's scroll view, drawing the rows of one `FeedRender`. It exists only when there is a render to draw.
///
/// Scrolling follows ONE design (round 11, 2026-11-26):
/// - No render, no scroll view (`FeedView`). The scroll view is created when the first rows are there, so it opens on
///   its end, computed from real rows.
/// - The feed `follows` its end until the owner's own scrolling stops that; resting on the end starts it again. A
///   scroll the app made itself never changes it.
/// - Every write of the position is decided AFTER a layout, from the numbers the scroll view measured
///   (`geometryChanged`, and the frame of the row being read, `rowLaidOut`): to the end while following; while
///   reading further up, back to where the row being read was on screen when the render landed (`FeedScrollMemory`,
///   round 12 row 2.7). No timer, no retry.
/// - The owner's own scroll is a hand on the feed (`FeedHold.scroll`): older rows wait while it moves the feed and land
///   when it rests, so the row being read is taken from a still screen and nothing pulls against the finger.
/// - Older rows load by themselves while he reads within a few screens of the oldest loaded row (`FeedEarlierLoad`,
///   row 2.8); their place is kept as after a tap.
struct FeedScroll: View {
    @Environment(AppModel.self) private var model
    @Environment(VoiceReader.self) private var voice
    @Environment(\.feedHand) private var hand
    let ref: SessionRef
    /// Read only by the "Load earlier" action, never while drawing: the rows and the lines and cards below them draw
    /// from `render` alone (round 12 row 2.5), so one change of the feed is one layout.
    let box: FeedBox
    let render: FeedRender
    let measures: FeedMeasures
    /// The rows were measured for the feed's current style: the debug size audit compares them (`RowSizeCheck`).
    let sizesCurrent: Bool
    /// The place between two layouts: the renderer hands it each render right before it lands (`FeedView`).
    let memory: FeedScrollMemory
    @State private var scrollPosition = ScrollPosition(edge: .bottom)
    /// True while the feed keeps its end in sight. Only the owner's finger turns it off.
    @State private var follows = true
    @State private var isAtEnd = true
    /// True while a scroll the app animates itself is on its way.
    @State private var appScrolls = false
    @State private var hasNewActivity = false
    /// The newest block when the feed stopped following: the pill counts the blocks after it (`FeedNewRows`).
    @State private var lastSeenBlockID: String?
    /// The load of older rows that runs, and when one may start by itself; `nearEdge`: the oldest loaded row is near.
    @State private var earlierLoad = FeedEarlierLoad()
    @State private var nearEdge = false
    /// What the last "Load earlier messages" brought, faded in and marked (nil before the first tap).
    @State private var earlier: EarlierRows?

    var body: some View {
        ScrollViewReader { proxy in
            feed.environment(\.showQuotedMessage, { quote, rowID in showQuoted(quote, from: rowID, using: proxy) })
        }
    }

    private var feed: some View {
        ScrollView {
            rows
        }
        .simultaneousGesture(TapGesture().onEnded { voice.stop(); Keyboard.dismiss() })
        .scrollDismissesKeyboard(.interactively)
        // A hard edge under the bar: chat lines must not show through the title and the status word.
        .scrollEdgeEffectStyle(.hard, for: .top)
        .scrollPosition($scrollPosition)
        .defaultScrollAnchor(.bottom, for: .initialOffset)
        .defaultScrollAnchor(follows ? .bottom : nil, for: .sizeChanges)
        .defaultScrollAnchor(.top, for: .alignment)
        .onScrollGeometryChange(for: FeedPinning.Viewport.self) { geometry in
            FeedPinning.Viewport(
                // In the coordinates `scrollTo(y:)` takes: 0 is the feed's start under the bar. The raw offset is
                // lower by the top inset (measured 2026-11-26: a write of the raw number landed 116 pt short).
                offset: geometry.contentOffset.y + geometry.contentInsets.top, visibleBottom: geometry.visibleRect.maxY,
                contentHeight: geometry.contentSize.height, containerHeight: geometry.containerSize.height
            )
        } action: { old, new in
            geometryChanged(from: old, to: new)
        }
        .onScrollPhaseChange { old, new in phaseChanged(from: old, to: new) }
        .onChange(of: model.sendSignal) { showEnd() }
        .onChange(of: render.lastBlockID) { if !follows { hasNewActivity = true } }
        .onChange(of: render.firstBlockID) { old, _ in olderRowsArrived(before: old) }
        // A new scroll view starts on its end, following it.
        .onAppear { memory.follows = follows }
        // A scroll view that goes away mid-scroll reports no rest: its hand is taken off here.
        .onDisappear { handOff() }
        .overlay(alignment: .top) { FeedNotice(ref: ref, place: .floating) }
        .overlay(alignment: .bottom) {
            if hasNewActivity, !follows { newActivityPill }
        }
    }

    /// A tap on the quote of an own message (#448): the feed shows the message it answers, when that message is loaded.
    /// The feed stops following the end, as for any scroll away from it.
    private func showQuoted(_ quote: String, from rowID: String, using proxy: ScrollViewProxy) {
        let rows = render.items.compactMap { item -> (id: String, text: String)? in
            switch item.content {
            case .own(let text, _), .answer(let text, _): (item.id, text)
            default: nil
            }
        }
        guard let original = model.quotedRow(of: quote, before: rowID, in: ref, rows: rows) else { return }
        setFollows(false, "quote tapped")
        withAnimation(Motion.state) { proxy.scrollTo(original, anchor: .center) }
    }

    /// The newest rows are laid out for real, not lazily: a lazy stack only estimates the height of rows it has not
    /// drawn, and every wrong estimate near the end showed as a blank screen, a short landing or a jump. Only rows
    /// far up the history (beyond `FeedPinning.eagerRows`) are lazy; their estimates cannot move the end.
    ///
    /// A new render lands without animation; only the rows it added at the very end while the feed follows fade in
    /// (`FeedChanges`, round 12 row 2.4).
    private var rows: some View {
        let items = render.items
        let eagerStart = FeedPinning.eagerStart(count: items.count)
        let arriving = render.animatedInserts(following: follows)
        return VStack(alignment: .leading, spacing: FeedMetrics.rowSpacing) {
            if render.canLoadMore {
                LoadEarlierButton(isLoading: earlierLoad.isLoading) { loadEarlier() }
            }
            if model.isEmptyNewChat(ref, showing: render) { NewChatHintRow(ref: ref) }
            if eagerStart > 0 {
                LazyVStack(alignment: .leading, spacing: FeedMetrics.rowSpacing) {
                    ForEach(items[..<eagerStart]) { row($0, arrives: false) }
                }
            }
            ForEach(items[eagerStart...]) { row($0, arrives: arriving.contains($0.id)) }
            WorkingLineRow(
                ref: ref, last: render.lastBlock, hasPending: render.hasPending,
                stepAbove: StepsLook.runningStepAboveOwnRows(items))
            FeedStepLog(ref: ref, feedHasRows: render.blockCount > 0)
            PendingRequestCards(ref: ref, requests: render.requests)
            AttentionCardView(ref: ref, feedShowsRequest: render.requests.showsRequest)
            ChatRepairRow(ref: ref)
            FeedNotice(ref: ref, place: .atEnd)
        }
        .padding(FeedMetrics.feedPadding)
        .coordinateSpace(.named(FeedAnchor.contentSpace))
        .landsWithoutAnimation(serial: render.serial)
    }

    @ViewBuilder
    private func row(_ item: FeedItem, arrives: Bool) -> some View {
        if item.id == earlier?.boundaryID, let earlier { EarlierRowsMark(label: earlier.label) }
        FeedRow(item: item, stepsLook: stepsLook(item)).equatable()
            .modifier(RowSizeCheck(item: item, active: sizesCurrent))
            .modifier(ArrivesAtEnd(id: item.id, isNew: arrives))
            .modifier(RowFrameReport(id: item.id) { rowLaidOut($0, at: $1) })
            .id(item.id)
    }

    /// A steps row is live (spinner and step name) only while it is the last row and nothing of the owner's is on its
    /// way; else the dots name the step (`StepsLook`, ticket 248). From the render alone.
    private func stepsLook(_ item: FeedItem) -> StepsLook {
        guard case .steps(let steps) = item.content else { return .finished }
        return StepsLook.look(isRunning: steps.isRunning, isLastRow: item.id == render.items.last?.id, hasPending: render.hasPending)
    }

    /// Outlined on the page colour (owner, 2026-11-24): full contrast, not a heavy black block. It shows only while
    /// the owner reads further up, so it never covers the newest message of a feed that follows.
    private var newActivityPill: some View {
        let count = FeedNewRows.count(blockIDs: render.blockIDs, lastSeenID: lastSeenBlockID)
        return Button(FeedNewRows.words(count: count), systemImage: "arrow.down") { withAnimation(Motion.state) { showEnd() } }
            .font(.subheadline.weight(.semibold))
            .foregroundStyle(.primary)
            .padding(.horizontal, 16)
            .padding(.vertical, 9)
            .background(.background, in: .capsule)
            .overlay(Capsule().strokeBorder(.primary, lineWidth: 1.5))
            .buttonStyle(.plain)
            .accessibilityIdentifier("new-activity")
            .padding()
    }

    /// The scroll view finished a layout or moved. This is the only place that decides a position from a change of
    /// the content: the numbers are measured, so the write is exact.
    private func geometryChanged(from old: FeedPinning.Viewport, to new: FeedPinning.Viewport) {
        measures.measured(from: old, to: new, model: model)
        memory.measured(new)
        let near = FeedEarlierLoad.isNearLoadedEdge(new)
        if nearEdge != near { nearEdge = near }
        // Not while the place is being written back: the rows are in, the offset is not moved below them yet.
        if !keepPlace() { loadEarlierAhead(nearEdge: near) }
        if isAtEnd != new.isAtEnd { isAtEnd = new.isAtEnd }
        // Also while not following: below the end there is nothing to read. Never under a finger, which may pull past it.
        if new.isPastEnd, !memory.scrolling, !appScrolls {
            if new.sizeChanged(from: old) {
                model.recordEvent("ui", "feed: \(Int(-new.distanceFromEnd)) pt past the end after a layout: to the end")
            }
            scrollPosition.scrollTo(edge: .bottom)
        }
        if new.isAtEnd {
            if hasNewActivity { hasNewActivity = false }
        } else if follows, !appScrolls {
            // Every measurement off the end is answered while following, not only one that changed the size. The
            // lines below the rows once read the feed at once while the rows came one build later, so one streamed
            // answer was two layouts a few milliseconds apart; the write for the second was dropped while the first
            // was on its way, and the answer stayed cut off under the composer (flow tour, 2026-11-30). The lines now
            // draw from the render, so a change is one layout; this rule stays as the safety net for any other two
            // layouts in a row (the session's status and the render arrive in different updates). The measurement
            // that follows a dropped write has the same size, so only this rule sees it.
            if new.sizeChanged(from: old), new.distanceFromEnd > FeedPinning.farFromEnd {
                model.recordEvent("ui", "feed: following, \(Int(new.distanceFromEnd)) pt from the end after a layout: to the end")
            }
            scrollPosition.scrollTo(edge: .bottom)
        }
    }

    /// A render landed while the owner reads further up: after each layout the row being read goes back to where it
    /// was on screen (older rows above, a row above that grew or went, the row itself changing height). The rows
    /// settle in more than one layout (measured 2026-11-26: a second one, taller by the mark, followed the first, and
    /// the write for it was dropped while the first was on its way). So while the place is held, every measurement
    /// that is not at the place is answered with a write.
    @discardableResult
    private func keepPlace() -> Bool {
        guard let target = memory.target() else { return false }
        model.recordEvent("ui", "feed: the row being read moved, back to its place at \(Int(target)) pt")
        scrollPosition.scrollTo(y: target)
        return true
    }

    /// A row was laid out: when it is the row being read, its new place is measured now, which can be after the scroll
    /// view's own report of the same layout.
    private func rowLaidOut(_ id: String, at frame: RowFrame?) {
        if memory.rowLaidOut(id, at: frame) { keepPlace() }
    }

    /// Only the owner's own scrolling changes `follows`: a finger stops it at once, so nothing pulls against it, and
    /// when that scroll comes to rest the feed follows again exactly when it rests on its end. A scroll the app made
    /// (`.animating`, or an `.idle` after it) says nothing about what the owner wants.
    ///
    /// The owner's scroll is also a hand on the feed (`FeedHold.scroll`): older rows wait while it moves the feed. At
    /// rest the order matters: `follows` is decided first, then the hand comes off (the older rows that waited land
    /// now, and the row being read is taken from this still screen), and only then is a next load looked for.
    private func phaseChanged(from old: ScrollPhase, to new: ScrollPhase) {
        measures.phaseChanged(to: new, model: model)
        // An animated scroll of the app's own (the pill) is left to finish; where it rests is checked once it is done.
        appScrolls = new == .animating
        if old == .animating, new == .idle, follows, !isAtEnd { scrollPosition.scrollTo(edge: .bottom) }
        switch new {
        case .tracking, .interacting, .decelerating:
            memory.scrolling = true
            hand?.began(.scroll)
            setFollows(false, "finger")
        case .idle where old == .interacting || old == .decelerating || old == .tracking:
            setFollows(isAtEnd, "came to rest")
            handOff()
            loadEarlierAhead(nearEdge: nearEdge)
        default:
            handOff()
        }
    }

    /// The owner's scroll ended: places may be held again, and older rows that waited for it land.
    private func handOff() {
        memory.scrolling = false
        hand?.ended(.scroll)
    }

    private func setFollows(_ value: Bool, _ why: String) {
        guard follows != value else { return }
        follows = value
        memory.follows = value
        lastSeenBlockID = value ? nil : render.lastBlockID
        model.recordEvent("ui", "feed: follows \(value) (\(why))")
    }

    /// The owner asked for the end (a send, the pill): the feed goes there and follows it from there.
    private func showEnd() {
        setFollows(true, "asked for the end")
        hasNewActivity = false
        scrollPosition.scrollTo(edge: .bottom)
    }

    /// Older rows go above. Their render is an older load: right before it lands the first row on screen is taken, and
    /// after its layouts the screen goes back to where that row was (`FeedScrollMemory`). While the owner's scroll
    /// moves the feed the render waits and lands at its rest (`FeedHold.scroll`), so the row is taken from where he
    /// stopped, not from where the load started.
    private func loadEarlier() {
        earlierLoad.begin(at: .now)
        awaitEarlier { await model.loadOlder(ref) }
    }

    /// The owner reads near the oldest loaded row: the next page is asked for before he gets there.
    private func loadEarlierAhead(nearEdge: Bool) {
        guard earlierLoad.mayStart(canLoadMore: render.canLoadMore, follows: follows, nearEdge: nearEdge) else { return }
        let wait = earlierLoad.begin(at: .now)
        model.recordEvent("ui", "feed: near the oldest loaded row: loading earlier by itself")
        awaitEarlier { await model.loadOlderAhead(ref, after: wait) }
    }

    private func awaitEarlier(_ load: @escaping () async -> Bool) {
        let first = box.feed.blocks.first?.id
        Task {
            let arrived = await load()
            // Rows came above: their landing ends the spinner. Else no rows will.
            guard box.feed.blocks.first?.id == first else { return }
            earlierLoad.ended(arrived: arrived)
        }
    }

    /// The mark above the rows that were there and the end of the spinner, in the same update as the rows themselves,
    /// so the feed is laid out once with all of it.
    private func olderRowsArrived(before previousFirst: String?) {
        guard earlierLoad.isLoading else { return }
        earlier = EarlierRows(blockIDs: render.blockIDs, previousFirstID: previousFirst)
        earlierLoad.ended(arrived: true)
    }
}

/// The chat's notice, at the end of the feed. The one about a quote whose original is not loaded floats at the top
/// instead: the owner reads further up where the quote is, and the feed must not move under the tap (#463). Its own view,
/// so a notice does not draw the rows again.
private struct FeedNotice: View {
    enum Place { case atEnd, floating }

    @Environment(AppModel.self) private var model
    let ref: SessionRef
    let place: Place

    var body: some View {
        let floats = model.notices[.session(ref)].map { QuotedReply.isNotLoadedNotice($0.text) } ?? false
        switch place {
        case .atEnd:
            if !floats { NoticeRow(scope: .session(ref)) }
        case .floating:
            if floats {
                NoticeRow(scope: .session(ref), edge: .top)
                    .padding(12)
                    .background(.background, in: .rect(cornerRadius: 16))
                    .overlay(RoundedRectangle(cornerRadius: 16).strokeBorder(.primary, lineWidth: 1.5))
                    .padding()
            }
        }
    }
}

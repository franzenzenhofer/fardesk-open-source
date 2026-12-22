import Foundation
import Observation

/// Turns one chat's inputs into the `render` its feed draws (one renderer per open feed view).
///
/// - It watches the inputs and takes a `FeedInput` after a change finished: one hop on the main actor, which also merges
///   every change of that turn into one snapshot. No timer is needed for that.
/// - Every change says what kind of load it is (`FeedLoadRequest`); the requests that arrive before a build starts are
///   merged into one (the kind of highest priority wins, the ids are united). One background build at a time
///   (`FeedRowBuilder`); when more changed meanwhile, it builds again after it, for the requests merged meanwhile.
///   Builds run at user-initiated priority, older rows one step lower (`FeedLoadRequest.isAwaited`).
/// - What needs no markdown is done at once on the main actor:
///   - a change of the outbox alone (a message sent, its state) is shown on the rows already built in the same turn
///     (`FeedItems.restate`), so a send never waits for a build;
///   - a change that touches only a few blocks and none of them an answer that must be parsed (a tool step, a status
///     line, an own message, a request card) is built in the hop itself (`FeedItems.buildsDirectly`): no background
///     build, the rows and the lines below them in one update.
/// - A feed that shows nothing yet and has rows gets its newest screen built at once, the rest in the background: a chat
///   opens on its rows. This is the one place markdown may be parsed on the main actor: at most
///   `FeedItems.firstScreenCharacters` of answers the cache does not hold, once per open. A screen that cannot be filled
///   within that (one very long answer) is built in the background too; the feed shows nothing until it is there.
/// - A finished render lands when the owner's hand is free (`FeedLanding`, spec 1.9): while the app reports a reason
///   (`began`, `ended`: the keyboard moving, a menu open, a drag, a row fading in, and for older rows the owner's own
///   scroll) it waits, the newest one wins, and it lands on the event that ends the last reason, or after
///   `FeedLanding.maxHold` at the latest (older rows wait for the scroll's rest). Builds go on meanwhile, from the
///   newest render made (`newest`), not from the one shown.
@MainActor
@Observable
public final class FeedRenderer {
    public typealias Build = @Sendable (FeedInput, FeedStyle, FeedRender?) async -> FeedRender

    /// What the feed draws; nil until `start`.
    public private(set) var render: FeedRender?
    /// Called right before a render lands, with the new render and the one shown until now: the feed takes its scroll
    /// state there (`FeedScrollMemory.willLand`), from the layout of the render still on screen.
    @ObservationIgnored public var willLand: (@MainActor (FeedRender, FeedRender?) -> Void)?

    @ObservationIgnored private let builder: FeedRowBuilder
    @ObservationIgnored private let build: Build
    @ObservationIgnored private var landing = FeedLanding()
    @ObservationIgnored private let maxHold: Double
    /// The one wake-up of a held render after `maxHold`; nil while nothing waits.
    @ObservationIgnored private var deadline: Task<Void, Never>?
    @ObservationIgnored private var source: (@MainActor () -> FeedInput)?
    @ObservationIgnored private var style = FeedStyle(width: 0, textSize: 0, boldText: false, displayScale: 1)
    @ObservationIgnored private var latest: FeedInput?
    /// The loads that arrived since the last build started, merged; nil when none waits.
    @ObservationIgnored private var queued: FeedLoadRequest?
    /// The load the running build answers; nil while none runs.
    @ObservationIgnored private var inFlight: FeedLoadRequest?
    /// Counts the watches: a change seen by an older watch than the newest one is left to the newest.
    @ObservationIgnored private var watch = 0
    /// Background builds started (the first one runs at a higher priority).
    @ObservationIgnored public private(set) var builds = 0
    /// Renders published (`FeedRender.serial` of the newest).
    @ObservationIgnored public private(set) var published = 0

    public convenience init(builder: FeedRowBuilder = FeedRowBuilder()) {
        self.init(builder: builder) { [builder] input, style, previous in
            await builder.build(input, style: style, previous: previous)
        }
    }

    init(builder: FeedRowBuilder, maxHold: Double = FeedLanding.maxHold, build: @escaping Build) {
        self.builder = builder
        self.maxHold = maxHold
        self.build = build
    }

    /// The newest render made: the one waiting to land, else the one shown. Every build and restate starts from it.
    private var newest: FeedRender? { landing.held ?? render }

    /// The owner's hand became busy on the feed: renders wait until it is free.
    public func began(_ hold: FeedHold) {
        landing.began(hold, at: Date())
    }

    /// The hand is free of `hold`: the waiting render lands now, when that was the last reason. When another reason
    /// still holds it (one the longest wait left waiting, as older rows during a scroll), the longest wait counts again.
    public func ended(_ hold: FeedHold) {
        if let free = landing.ended(hold) {
            show(free)
        } else if landing.held != nil {
            waitAtMost()
        }
    }

    /// Starts watching `input` (or again, after `stop`); the first render is made now.
    public func start(style: FeedStyle, input: @escaping @MainActor () -> FeedInput) {
        self.style = style
        source = input
        take()
    }

    /// No builds and no new render until `start`. A render that waits is dropped: `start` takes the input again.
    public func stop() {
        source = nil
        landing.reset()
        deadline?.cancel()
        deadline = nil
    }

    /// The width, text size, display scale or what rows are measured with changed: the rows are measured again (their
    /// content is kept, nothing is parsed).
    public func setStyle(_ style: FeedStyle) {
        guard style != self.style else { return }
        self.style = style
        startBuildIfNeeded()
    }

    /// Takes the input now, without waiting for the hop: a message just sent shows in this turn. `request` is the kind
    /// of load this is, when the inputs do not say it themselves (a send changes the outbox, not the feed).
    public func refreshNow(_ request: FeedLoadRequest? = nil) {
        if let request { queued = queued.adding(request) }
        take()
    }

    private func take() {
        guard let source else { return }
        watch += 1
        let current = watch
        let input = withObservationTracking { source() } onChange: { [weak self] in
            Task { @MainActor in self?.changed(seenBy: current) }
        }
        update(input)
    }

    private func changed(seenBy seen: Int) {
        guard seen == watch else { return }
        take()
    }

    private func update(_ input: FeedInput) {
        latest = input
        if let load = input.load { queued = queued.adding(load) }
        guard let render = newest, render.blockCount > 0 || input.blocks.isEmpty else { return firstScreen(input) }
        if let direct = directly(render, input) {
            publish(direct, answering: inFlight)
        } else if let restated = restated(render, to: input.outbox) {
            publish(restated, answering: nil)
        }
        startBuildIfNeeded()
    }

    /// The newest screen of the feed, built now and not measured (text is measured off the main thread); the rest, and
    /// every size, follows in the background. Over the parse budget the screen itself is built in the background.
    private func firstScreen(_ input: FeedInput) {
        guard let start = FeedItems.startBuiltAtOnce(of: input.blocks, needsParse: builder.needsParse) else {
            return buildFirstScreen(input)
        }
        ChatSignposts.begin(.build)
        publish(FeedItems.make(input, style: style.unmeasured, previous: nil, from: start, parse: builder.parsed), answering: nil)
        ChatSignposts.end(.build)
        startBuildIfNeeded()
    }

    /// The first screen of `input`, built in the background. The queued load stays queued for the whole build after it.
    private func buildFirstScreen(_ input: FeedInput) {
        guard source != nil, inFlight == nil else { return }
        inFlight = queued ?? .samePlace()
        ChatSignposts.begin(.build)
        Task(priority: .userInitiated) { [builder, style] in
            let start = FeedItems.firstScreenStart(of: input.blocks)
            self.finished(await builder.buildFirstScreen(input, style: style.unmeasured, from: start))
        }
    }

    /// The render of `input` made now, on the main actor, when that parses nothing and touches few rows; nil when it
    /// needs the background build (an answer to parse, many rows, a first screen to complete, another style).
    private func directly(_ render: FeedRender, _ input: FeedInput) -> FeedRender? {
        guard render.version != input.version, render.style == style, FeedItems.buildsDirectly(input, from: render) else { return nil }
        ChatSignposts.begin(.build)
        defer { ChatSignposts.end(.build) }
        return FeedItems.make(input, style: style, previous: render, parse: builder.parsed)
    }

    /// `render` with the outbox facts of `outbox`, when they differ and can be shown on its rows: on the same feed, or
    /// when the change only adds messages (a message that leaves waits for the build that brings its row).
    private func restated(_ render: FeedRender, to outbox: FeedInput.OutboxFacts) -> FeedRender? {
        guard render.outbox != outbox, latest?.version == render.version || outbox.onlyAdds(to: render.outbox) else { return nil }
        return FeedItems.restate(render, outbox: outbox)
    }

    private func startBuildIfNeeded() {
        guard source != nil, inFlight == nil, let latest, let render = newest else { return }
        guard render.version != latest.version || render.style != style || render.isFirstScreen else { return }
        let request = queued ?? .samePlace()
        queued = nil
        inFlight = request
        let priority: TaskPriority = builds == 0 || request.isAwaited ? .userInitiated : .medium
        builds += 1
        ChatSignposts.begin(.build)
        Task(priority: priority) { [build, style] in
            let made = await build(latest, style, render)
            self.finished(made)
        }
    }

    private func finished(_ made: FeedRender) {
        ChatSignposts.end(.build)
        let answered = inFlight
        inFlight = nil
        guard source != nil else { return }
        // A render made meanwhile from a newer feed (a first screen, a direct build) wins over an older build.
        if let render = newest, render.version > made.version { return startBuildIfNeeded() }
        publish(latest.flatMap { restated(made, to: $0.outbox) } ?? made, answering: answered)
        startBuildIfNeeded()
    }

    /// Hands `new` to the gate with the load it answers: `load`, and every queued one when it shows the newest input
    /// whole. It lands now, or when the owner's hand is free.
    private func publish(_ new: FeedRender, answering load: FeedLoadRequest?) {
        var new = new
        if new.version == latest?.version, !new.isFirstScreen, let queued {
            new.load = load.adding(queued)
            self.queued = nil
        } else {
            new.load = load ?? queued ?? .samePlace()
        }
        if let free = landing.offer(new, over: render, now: Date()) {
            show(free)
        } else {
            waitAtMost()
        }
    }

    /// Shows `new`, with how its rows differ from the rows shown until now (`FeedChanges`, by id).
    private func show(_ new: FeedRender) {
        deadline?.cancel()
        deadline = nil
        var new = new
        new.changes = FeedChanges(from: render?.items, to: new.items)
        published += 1
        new.serial = published
        willLand?(new, render)
        render = new
    }

    /// A render waits: it lands after `maxHold` at the latest, whatever event is missed. One wake-up, not a retry.
    private func waitAtMost() {
        guard deadline == nil else { return }
        deadline = Task { [weak self, maxHold] in
            try? await Task.sleep(for: .seconds(maxHold))
            guard !Task.isCancelled, let self else { return }
            self.deadline = nil
            if let due = self.landing.due() { self.show(due) }
        }
    }
}

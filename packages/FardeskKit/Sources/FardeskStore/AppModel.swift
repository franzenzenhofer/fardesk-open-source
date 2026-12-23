import FardeskClient
import FardeskDemo
import FardeskModels
import Foundation
import Observation

/// The app's single observable model: login phase, machines, sessions, feeds and every action.
/// SwiftUI reads it; the pure reducer (`AppState`) and the clients do the work.
@MainActor
@Observable
public final class AppModel {
    public enum Phase: Equatable, Sendable {
        /// The app just started: the stored login is being checked. Never the login screen yet.
        case launching
        case loggedOut
        case loggingIn
        case ready
    }

    public internal(set) var state = AppState() {
        didSet {
            refreshUpdatePlan()
            onChatsChange?()
        }
    }
    /// Which machines are older than the newest one, and where the package comes from. Kept here and recomputed only
    /// when a machine's name, connection or version changes, never on every read by a view.
    public internal(set) var updatePlan = UpdatePlan(machines: [])
    @ObservationIgnored var updatePlanInputs: [UpdatePlanInput] = []
    /// Every session's feed, outside `state`: an activity row wakes only the screen that shows that session.
    public let feeds = FeedStore()
    /// Called when a session's feed changed through a stream row (the pinned Live Activity follows one feed).
    @ObservationIgnored public var onFeedChange: ((SessionRef, SessionFeed) -> Void)?
    /// Called with the id of a request a live stream row has resolved (answered, allowed, denied, expired): the app takes
    /// its delivered notification off the screen (#112, `PushWithdrawal`).
    @ObservationIgnored public var onRequestResolved: ((String) -> Void)?
    /// Told about every picture this device uploaded: chat id, the path of the stored copy, the bytes (see `keepSentPictures`).
    @ObservationIgnored var onAttachmentStored: ((String, String, Data) -> Void)?
    public internal(set) var phase = Phase.launching
    /// The pretend machines this model shows instead of real ones (nil = a normal model). See `AppModel+Demo.swift`.
    public internal(set) var demo: DemoWorld?
    @ObservationIgnored var demoEvents: Task<Void, Never>?
    @ObservationIgnored var demoScratch: URL?
    public internal(set) var loginError: String?
    /// The one alert on screen (nil = none). Set only through `raise`.
    public internal(set) var lastError: String?
    /// The failure of a computer behind the alert, for its Try again and Report (nil: the alert is about this device).
    public internal(set) var lastErrorFailure: FailureContext?
    /// What became of each "Report to the Coordinator", and the reports kept for later (AppModel+Report.swift).
    public internal(set) var failureReports = FailureReports()
    /// The failure behind the card of each new chat whose start failed.
    public internal(set) var newChatFailureContexts: [SessionRef: FailureContext] = [:]
    /// A chat a Try again started (a resume, a fork): the screen opens it once, then sets this back to nil.
    public var chatToOpen: SessionRef?
    @ObservationIgnored var failureRetries = FailureRetries()
    @ObservationIgnored var sendingKeptReports = false
    /// Ends with every logout and wipe, and per machine when it is forgotten (`Lifetime.swift`).
    @ObservationIgnored var loginLifetime = Lifetime()
    @ObservationIgnored var machineLifetimes: [UUID: Lifetime] = [:]
    public internal(set) var machines = MachineList()
    /// Computers the machine just paired with knows and this app does not have (direct mode; AppModel+Reinstall.swift).
    public internal(set) var unpairedPeers: [Peer] = []
    /// How the hub answers (nil without a hub): drives the line at the top of the Machines screen.
    public internal(set) var hubStatus: HubStatus?
    /// Messages on their way: shown in the feed the moment they are tapped.
    public internal(set) var outbox = Outbox() {
        didSet {
            listNewChats()
            keepOutbox()
            // Taken by the computer or discarded: the copy the drafts hold of it is not needed any more.
            if drafts.hasHandoffs { drafts.settle(oldValue.keptIDs.subtracting(outbox.keptIDs)) }
        }
    }
    /// What is happening for a session (starting, opening, resuming...), step by step.
    public internal(set) var stepLogs: [SessionRef: StepLog] = [:]
    /// A session that was being started and now exists (the screen switches to it).
    public internal(set) var startedSessions: [SessionRef: SessionRef] = [:]
    /// A chat whose held message the computer sent into the conversation that took its place (its cold question was
    /// answered "New conversation", #246): the screen that shows the old chat right then follows. Opening the old chat
    /// later shows the old chat.
    public internal(set) var continuedChats: [SessionRef: SessionRef] = [:]
    /// The process of each chat whose terminal dialog the owner just answered: a chat that waited at a question Claude
    /// Code asks before the chat exists (trust this folder?) goes on under a new id (`followAnsweredChats`).
    @ObservationIgnored var answeredProcesses: [SessionRef: Int] = [:]
    /// The latest action result per place: inside its session's feed, or at the top of the list.
    public internal(set) var notices: [NoticeScope: ActionFeedback] = [:]
    /// Counts failures the user should feel (one error haptic each).
    public internal(set) var failureSignal = 0
    /// Counts the user's sends: the feed scrolls to the bottom on every change.
    public internal(set) var sendSignal = 0
    /// Sessions that need the user, set only when it really changes (the badge, the widget).
    public internal(set) var needsYou: [NeedsYouItem] = []
    /// The online machines with what the New Session sheet needs of them, set only when it changes (the sheet does not
    /// read the whole state, so a stream of activity rows does not rebuild it).
    public internal(set) var onlineMachines: [OnlineMachine] = []
    /// Each Resend while its files are still loading from the computer (AppModel+Resend.swift).
    var preparingResends: [ResendKey: Task<SubmitResult, Never>] = [:]
    /// Chats whose image the coordinator is making: the Image section shows it and does not offer the button again.
    public internal(set) var pendingImageRequests = PendingImageRequests()
    /// Debug flow tour only (`-FardeskDemoActions`): the demo acts on its pretend machines instead of greying actions.
    public var demoActionsAllowed = false
    /// Chats this app created that may not be listed yet (AppModel+NewChat.swift): waiting for the first message,
    /// creating, created or failed.
    public internal(set) var newChats: [SessionRef: NewChatState] = [:] {
        didSet {
            listNewChats()
            keepOutbox()
        }
    }
    /// New chats of an earlier run whose start had no answer (`AppModel+NewChatRestore.swift`).
    @ObservationIgnored var unconfirmedStarts: Set<SessionRef> = []
    /// What each new chat was asked for: Try again and Change something start from it. Changes with `newChats`.
    @ObservationIgnored public internal(set) var newChatOrigins: [SessionRef: NewChatOrigin] = [:]
    /// The creation of each new chat while it runs: a message or the first load of its feed waits for it.
    @ObservationIgnored var chatCreations: [SessionRef: Task<Bool, Never>] = [:]
    /// The sessions the "Older chats" screen read last, so a chat opened from there has its summary.
    public internal(set) var browsed: [SessionRef: SessionSummary] = [:] {
        didSet { onChatsChange?() }
    }
    /// Called whenever the chats on this device may have changed (`state` or `browsed`): the chat search follows them.
    /// Cheap to call often; the receiver coalesces. A chat's activity rows never call it (they live in `feeds`).
    @ObservationIgnored public var onChatsChange: (@MainActor () -> Void)?
    /// The last answer of each machine to "recent folders", so the New Session sheet shows folders in its first frame.
    @ObservationIgnored var recentFolderAnswers: [UUID: RecentFolders] = [:]
    /// The app's search index: the repair engine rebuilds and checks it (#557). Set by the app at launch.
    public var searchRepairer: SearchRepairer?
    /// Every Fix it by what it repairs: at most one active per target, and its progress (`AppModel+Repair.swift`).
    public internal(set) var repairs = Repairs()
    /// Each chat start (resume, fork...) while it runs.
    @ObservationIgnored var chatStarts: [ChatStart.Key: Task<SessionRef?, Never>] = [:]
    /// The Coordinator's session as a hub from before 4.49 names it; nil until it exists. Cached on disk.
    public internal(set) var coordinatorSessionID: String?
    /// When the hub last said the Coordinator's session had ended (`GET /v1/coordinator`, feature `coordinator-status`);
    /// nil while it runs or is not known. The list hides an ended Coordinator, so this is how its screen learns it stopped.
    public internal(set) var coordinatorEndedSeenAt: Date?
    /// How the update of each machine stands while **Update all** runs, and after it.
    public internal(set) var machineUpdates: [UUID: MachineUpdateProgress] = [:]
    /// The version each machine's update aimed at, set beside `machineUpdates` when its update starts: Fix it still knows
    /// the intended version after the plan no longer names a source (#553).
    public internal(set) var updateIntents: [UUID: String] = [:]
    /// Machines whose missing hooks are being installed right now.
    public internal(set) var repairingHooks: Set<UUID> = []
    @ObservationIgnored var updateRun: Task<Void, Never>?
    /// Called after every state change with the new state (cheap: a value copy); the app hands it to the ExtensionWriter.
    @ObservationIgnored public var onStateChange: ((AppState) -> Void)?
    /// Called once when nobody is logged in any more (logout, wipe, revoke); the app ends every Live Activity at once (#425).
    @ObservationIgnored public var onLoggedOut: (() -> Void)?
    @ObservationIgnored var startInFlight = false
    /// `stop()` ran and `start()` has not run since: the in-memory state is still good (see `StartKind`).
    @ObservationIgnored var pausedInBackground = false
    /// What each place says and until when (`NoticeClock`); `notices` holds what is on screen now.
    @ObservationIgnored var noticeClocks: [NoticeScope: NoticeClock] = [:]
    /// Looks at a place's notice again when its clock says it changes next.
    @ObservationIgnored var noticeClears: [NoticeScope: Task<Void, Never>] = [:]
    @ObservationIgnored var knownHubName: String?
    /// The hub's current run of failed polls (nil while it answers); see `HubFailureRun`.
    @ObservationIgnored var hubFailureRun: HubFailureRun?
    /// The stand-ins this run of the app got a key for, or was refused one (`AppModel+StandIn.swift`).
    @ObservationIgnored var standInsWithKey: Set<String> = []
    /// The stand-ins are being asked to take over right now.
    @ObservationIgnored var asksStandIns = false
    /// The login whose keys are on their way from the hub: every order ends the keys of the one before.
    @ObservationIgnored var standInKeysAskedWith: String?
    /// The order of the hub polls, so an older answer that lands last is dropped (`HubPollOrder`).
    @ObservationIgnored var hubPolls = HubPollOrder()
    @ObservationIgnored var alertGate = AlertGate()

    /// Why nothing answers, when nothing does.
    public internal(set) var connectivityBanner: ConnectivityBanner?
    @ObservationIgnored var bannerConnections: [ConnectionState] = []
    /// When the connectivity banner appeared, for the duration in the "machines answer again" report.
    @ObservationIgnored var bannerShownAt: Date?
    /// When the banner may show: after a quiet time, for a minimum time (AppModel+ConnectivityBanner.swift).
    @ObservationIgnored var bannerClock = ConnectivityBannerClock()
    /// Looks at the banner again when its clock says it changes next.
    @ObservationIgnored var bannerTick: Task<Void, Never>?

    private func keepOutbox() {
        outboxKeeper.keep(outbox.messages, starts: newChatStarts)
    }

    /// Shows an alert unless one is already showing or the same text was just shown.
    func raise(_ message: String, failure: FailureContext? = nil) {
        guard alertGate.admit(message, showing: lastError, now: Date()) else { return }
        lastError = message
        lastErrorFailure = failure
    }

    /// An internal failure that belongs to one machine: reported, and said in words naming the machine and the action.
    func raiseFailure(_ error: any Error, machineID: UUID, action: String) {
        raise(
            ErrorText.message(machine: machineName(machineID), action: action, error: error),
            area: action, error: error, machineID: machineID
        )
    }

    func machineName(_ machineID: UUID) -> String {
        state.machines.first { $0.id == machineID }?.shownName ?? machines.endpoints.first { $0.id == machineID }?.name ?? "Unknown machine"
    }

    let configuration: AppModelConfiguration
    var access: MachineAccess
    var auth: AuthSession
    let localWipe: LocalWipe
    /// Every cache write goes through here: off the main thread, coalesced, only when something changed.
    public let cacheWriter: CacheWriter
    /// The unsent text, pictures and files of every composer, per chat (AppModel+Drafts.swift).
    public let drafts: DraftStore
    /// The outbox on disk: what no computer took yet survives a killed app (#261, OutboxKeeper.swift).
    public let outboxKeeper: OutboxKeeper
    @ObservationIgnored var streams: [UUID: Task<Void, Never>] = [:]
    @ObservationIgnored var hubPoll: Task<Void, Never>?
    @ObservationIgnored var telemetryLoop: Task<Void, Never>?
    /// Hub mode: the one registration with the hub, once per token and choices.
    @ObservationIgnored var pushRegistrationKey: String?
    /// What this device registers: on every machine in direct mode, which machines took it (AppModel+Push.swift); with
    /// the hub in hub mode, kept so a registration that did not reach the hub goes again.
    @ObservationIgnored var pushRequest: PushRegistration?
    @ObservationIgnored var pushRegisteredMachines: Set<UUID> = []
    @ObservationIgnored var pushRegistering: Set<UUID> = []
    /// The pairing that runs: a second `pair(link:)` for that same link waits for it and reports its outcome (#337);
    /// one for any other link is told it is busy (#533).
    @ObservationIgnored var pairing: InFlightPairing?
    /// One chain of deliveries per chat: a message goes out after the one sent before it (AppModel+Outbox.swift).
    @ObservationIgnored var deliveryChains: [SessionRef: Task<Void, Never>] = [:]
    /// Chats a `/clear` typed here runs on right now: a message typed meanwhile waits and goes to the new conversation (#246).
    @ObservationIgnored var clearingChats: Set<SessionRef> = []
    /// The timer that sends a chat's messages again after a transport failure, and how often it fired in a row.
    @ObservationIgnored var resendTimers: [SessionRef: Task<Void, Never>] = [:]
    @ObservationIgnored var resendAttempts: [SessionRef: Int] = [:]
    /// The timer that fails messages stuck at one check (AppModel+SentWatch.swift).
    @ObservationIgnored var sentWatch: Task<Void, Never>?
    /// The HTTP work of each message that goes out now, so Cancel on a picture's ring can stop it (AppModel+SendFailure.swift).
    @ObservationIgnored var sendingWork: [UUID: Task<SendAnswer, any Error>] = [:]
    /// How far the files of each message on its way have gone up; only the ring on the picture reads it.
    public let uploads = UploadProgress()
    /// The one owner of the relay work (turn on, sync, turn off, cleanup), run in order (R10, AppModel+Relay.swift).
    public let relayWork = RelayWork()
    /// How often the app went to the background: a send that sees it change ran while the app slept (its time says so).
    @ObservationIgnored var backgroundEntries = 0
    /// Counts the live updates of a chat's feed and of a machine's state; an HTTP answer that was asked for before the
    /// count moved is older than what the stream said since and must not put it back (AppModel+Generations.swift).
    @ObservationIgnored var feedGenerations: [SessionRef: Int] = [:]
    /// The chats whose catch-up read is on its way; true when another was asked for meanwhile.
    @ObservationIgnored var catchUpAskedAgain: [SessionRef: Bool] = [:]
    @ObservationIgnored var machineGenerations: [UUID: Int] = [:]
    @ObservationIgnored var streamTokens: [UUID: UUID] = [:]
    @ObservationIgnored var dirtyFeeds: Set<SessionRef> = []
    /// How often a session's cached rows were read from disk (a chat already in memory is not read again).
    @ObservationIgnored var feedCacheReads = 0
    @ObservationIgnored var feedFlush: Task<Void, Never>?
    @ObservationIgnored var flushingTelemetry = false
    /// A flush was asked for while another ran: it runs once more right after, so no report waits for the next interval.
    @ObservationIgnored var telemetryFlushQueued = false

    public init(configuration: AppModelConfiguration) {
        self.configuration = configuration
        let initialAccess = MachineAccess(tokens: configuration.tokens, timeout: configuration.requestTimeout, hub: configuration.hub, transport: configuration.hubTransport)
        access = initialAccess
        auth = AuthSession(access: initialAccess)
        localWipe = LocalWipe(tokens: configuration.tokens, cache: configuration.cache, mirror: configuration.machineMirror)
        bannerClock = ConnectivityBannerClock(timing: configuration.connectivityBannerTiming)
        let telemetry = configuration.telemetry
        let identity = configuration.telemetryIdentity
        let report: @Sendable (String, any Error) -> Void = { what, error in
            telemetry.enqueue(identity.report(error.localizedDescription, area: what))
        }
        cacheWriter = CacheWriter(
            cache: configuration.cache, machinesFile: configuration.machinesFile,
            mirror: configuration.machineMirror, delay: configuration.cacheWriteDelay,
            onFailure: report
        )
        drafts = DraftStore(files: configuration.drafts, onFailure: report)
        outboxKeeper = OutboxKeeper(files: configuration.outbox, onFailure: report) { [drafts] stored in
            Task { @MainActor in drafts.settle(stored) }
        }
        let saved = try? configuration.machinesFile.load()
        looksPaired = configuration.hub != nil || saved.map { !$0.endpoints.isEmpty || $0.hub != nil } == true
        loadMachineOrder()
    }

    /// The saved machine list names a machine or a hub: the launch screen already has the shape of the list. Only a
    /// hint for the first frame; `start()` reads the file again and reports a file it cannot read.
    public let looksPaired: Bool

    public var isLoggedIn: Bool { phase == .ready }

    /// A clean start: nothing is paired and there is no hub, so a password has nothing to log in to. The app shows
    /// the onboarding (pair a machine) instead of the password form.
    public var needsOnboarding: Bool { phase == .loggedOut && machines.endpoints.isEmpty && !isHubMode }
}

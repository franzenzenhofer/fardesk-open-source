import FardeskClient
import FardeskModels
import Foundation

/// Everything the app needs injected: where things are stored and how this device calls itself.
public struct AppModelConfiguration: Sendable {
    public let machinesFile: MachineListFile
    public let tokens: TokenStore
    /// The Keychain copy of the machine list that survives deleting the app (nil: none kept, as in the CLI and the demo).
    public let machineMirror: MachineListMirror?
    public let cache: OfflineCache
    public let deviceName: String
    public let requestTimeout: TimeInterval
    public let backoff: BackoffPolicy
    /// Whether this device is on Tailscale; read only when no machine answers.
    public let tailscaleIsOn: @Sendable () -> Bool
    /// Errors waiting to be reported to the machines.
    public let telemetry: TelemetryQueue
    public let telemetryIdentity: TelemetryIdentity
    /// The hub to go through, or nil to talk to every machine itself.
    public let hub: HubLink?
    public let hubPollInterval: TimeInterval
    /// One hub poll, and a pull-to-refresh read of an online machine, gives up after this (the normal timeout is 15 s).
    /// 12 s because on a weak mobile link a slow answer is common and a dropped one is worse than a late one.
    public static let defaultHubPollTimeout: TimeInterval = 12
    public let hubPollTimeout: TimeInterval
    /// A hub that keeps failing is reported unreachable (banner, machines offline) only after this long: on a weak
    /// mobile link most failures end within seconds, and the last known state is the better answer meanwhile.
    public static let defaultHubFailureGrace: TimeInterval = 30
    public let hubFailureGrace: TimeInterval
    /// A hub that does not answer for this long is asked about at its stand-ins. Sooner than the grace: they look for the
    /// hub themselves, so a weak link of this device changes nothing.
    public static let defaultStandInAfter: TimeInterval = 10
    public let standInAfter: TimeInterval
    /// How long a machine that is already offline is given to answer a refresh: it comes back or it does not.
    public static let defaultOfflineProbeTimeout: TimeInterval = 6
    public let offlineProbeTimeout: TimeInterval
    /// How long cache writes wait for more changes.
    public let cacheWriteDelay: TimeInterval
    /// Requests go to this address while the app stays logged in to `hub` (DEBUG: simulates a hub that is down).
    public let hubTransport: URL?
    public let telemetryInterval: TimeInterval
    /// Where the order the user chose in the app is kept (nil = alphabetical, nothing kept).
    public let machineOrderFile: MachineOrderFile?
    /// How often an update is followed, and when it is given up (docs/VERSIONING.md: every 3 s, after 5 minutes).
    public let updatePollInterval: TimeInterval
    public let updateGiveUpAfter: TimeInterval
    /// How many rows the first request for a chat's feed asks for.
    public static let defaultFirstPageRows = 50
    public let firstPageRows: Int
    /// When the "no machine answers" banner shows and how long it stays (`ConnectivityBannerClock`).
    public let connectivityBannerTiming: SpinnerTiming
    /// Where the composer drafts are kept across a restart (nil: only in memory while the app runs).
    public let drafts: (any DraftFiles)?
    /// Where the messages no computer took yet are kept across a restart (#261; nil: only in memory while the app runs).
    public let outbox: (any DraftFiles)?
    /// The kind of device this app runs on, for the repair instruction (#560); the iOS app says `tablet` on an iPad.
    public let devicePlatform: DevicePlatform
    /// This device's own tailnet addresses: a Mac that is the affected computer is at it (`InitiatingDevice`).
    public let ownAddresses: @Sendable () -> Set<String>

    public init(
        machinesFile: MachineListFile,
        tokens: TokenStore,
        cache: OfflineCache,
        deviceName: String,
        machineMirror: MachineListMirror? = nil,
        requestTimeout: TimeInterval = FardeskAPI.defaultTimeout,
        backoff: BackoffPolicy = .standard,
        tailscaleIsOn: @escaping @Sendable () -> Bool = TailscaleInterface.isUp,
        telemetryFile: URL? = nil,
        telemetryIdentity: TelemetryIdentity = .current,
        telemetryInterval: TimeInterval = 60,
        hub: HubLink? = nil,
        hubPollInterval: TimeInterval = 5,
        hubPollTimeout: TimeInterval = AppModelConfiguration.defaultHubPollTimeout,
        hubFailureGrace: TimeInterval = AppModelConfiguration.defaultHubFailureGrace,
        standInAfter: TimeInterval = AppModelConfiguration.defaultStandInAfter,
        offlineProbeTimeout: TimeInterval = AppModelConfiguration.defaultOfflineProbeTimeout,
        hubTransport: URL? = nil,
        cacheWriteDelay: TimeInterval = CacheWriter.delay,
        machineOrderFile: MachineOrderFile? = nil,
        updatePollInterval: TimeInterval = 3,
        updateGiveUpAfter: TimeInterval = 300,
        firstPageRows: Int = AppModelConfiguration.defaultFirstPageRows,
        connectivityBannerTiming: SpinnerTiming = ConnectivityBannerClock.standard,
        drafts: (any DraftFiles)? = nil,
        outbox: (any DraftFiles)? = nil,
        devicePlatform: DevicePlatform = .current,
        ownAddresses: @escaping @Sendable () -> Set<String> = TailscaleInterface.addresses
    ) {
        self.devicePlatform = devicePlatform
        self.ownAddresses = ownAddresses
        self.drafts = drafts
        self.outbox = outbox
        self.connectivityBannerTiming = connectivityBannerTiming
        self.firstPageRows = max(1, firstPageRows)
        self.cacheWriteDelay = cacheWriteDelay
        self.updatePollInterval = updatePollInterval
        self.updateGiveUpAfter = updateGiveUpAfter
        self.machineOrderFile = machineOrderFile
        self.hubTransport = hubTransport
        self.hubPollTimeout = hubPollTimeout
        self.hubFailureGrace = hubFailureGrace
        self.standInAfter = standInAfter
        self.offlineProbeTimeout = offlineProbeTimeout
        self.hub = hub
        self.hubPollInterval = hubPollInterval
        telemetry = TelemetryQueue(file: telemetryFile)
        self.telemetryIdentity = telemetryIdentity
        self.telemetryInterval = telemetryInterval
        self.tailscaleIsOn = tailscaleIsOn
        self.machinesFile = machinesFile
        self.tokens = tokens
        self.machineMirror = machineMirror
        self.cache = cache
        self.deviceName = deviceName
        self.requestTimeout = requestTimeout
        self.backoff = backoff
    }
}

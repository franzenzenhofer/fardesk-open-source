import FardeskModels
import FardeskSearch
import FardeskStore
import Foundation
#if os(iOS)
import UIKit
#endif

/// Process-wide objects the SwiftUI app and the push delegate share.
@MainActor
final class AppServices {
    static let shared = AppServices()

    nonisolated static let keychainService = AppIdentity.bundleID
    nonisolated static let apnsTokenKey = "apnsToken"
    nonisolated static let pushRelayEnabledKey = "pushRelayEnabled"

    let model: AppModel
    let coordinator = SessionCoordinator()
    /// The one chat search of the real model, made at launch and kept current with its chats. It is always there: an
    /// index that could not be opened is said by the feed itself and can be opened again from the list (#534).
    let searchFeed: SearchFeed?
    /// Demo mode (pretend machines in a model of their own); idle until the user asks to see it.
    let demo = DemoMode()
    /// The one reader of replies for the whole app: every screen with a composer needs it in its environment.
    let voice = VoiceReader()
    let extensionWriter: ExtensionWriter
    /// The app lock: Face ID / passcode, when it asks again, and the text the widgets may show while locked.
    let lock: AppLockController
    #if os(iOS)
    let liveActivity = LiveActivityController()
    /// The window above everything that holds the lock screen and the privacy cover.
    let lockWindow: LockWindowPresenter
    #endif

    private init() {
        lock = AppLockController()
        #if os(iOS)
        lockWindow = LockWindowPresenter(lock: lock)
        #endif
        let model = AppModel(configuration: Self.configuration())
        self.model = model
        let feed = SearchFeed.following(model)
        searchFeed = feed
        model.searchRepairer = feed.repairer()
        model.keepSentPictures(in: .shared)
        #if os(iOS)
        let writer = ExtensionSync.makeWriter(liveActivity: liveActivity)
        let pinned = liveActivity.pinned
        liveActivity.onPinnedChange = { ref in Task { await writer.setPinned(ref) } }
        Task { await writer.setPinned(pinned) }
        #else
        let writer = ExtensionSync.makeWriter(liveActivity: NoLiveActivity())
        #endif
        extensionWriter = writer
        ExtensionSync.install(model: model, writer: writer)
        wireLock()
        #if os(iOS)
        Task.detached(priority: .utility) { VoiceFileSink.removeLeftovers() }
        #endif
        // A request answered anywhere takes its delivered notification off the screen as soon as the chat's own stream
        // says so, not only when the daemon's "resolved" push arrives (#112).
        model.onRequestResolved = { requestID in Task { await DeliveredNotifications.remove(requestID: requestID) } }
        Self.startWatchdog(reporting: model)
        if DebugFlags.demo {
            // Screenshots with invented data: straight into the demo, the real model never starts. Starting it reads
            // the pairing token from the keychain, and an unsigned Debug build waits there on the keychain's access
            // check before any window exists (seen 2026-11-24 with the Mac screenshot tool).
            demo.enter()
        } else {
            Task {
                await model.start()
                // A turn-off that could not end every relay registration finishes here (R09); a clean-start UI test leaves the
                // relay keys of the real app alone.
                if !DebugFlags.cleanStart { await model.resumeRelayCleanup(vault: .shared()) }
            }
        }
    }

    private static func startWatchdog(reporting model: AppModel) {
        let log = HangLog(url: URL.applicationSupportDirectory.appending(path: "Fardesk/hangs.jsonl"))
        for hang in log.takeAll() {
            model.recordEvent("hang", "main thread blocked at \(hang.breadcrumb) (\(hang.at.formatted(.iso8601)))", since: Date(timeIntervalSinceNow: -hang.seconds))
        }
        let note = DebugFlags.uiTest ? "UI test run: XCUITest element queries run on the main thread" : nil
        Watchdog(log: log, note: note).start()
        #if DEBUG
        let blocked = DebugFlags.blockMainSeconds
        if blocked > 0 {
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) {
                Breadcrumbs.mark("debug block")
                Thread.sleep(forTimeInterval: blocked)
                Breadcrumbs.mark("idle")
            }
        }
        #endif
    }

    var apnsToken: String? { UserDefaults.standard.string(forKey: Self.apnsTokenKey) }

    var apnsEnvironment: APNsEnvironment {
        #if DEBUG
        .sandbox
        #else
        .production
        #endif
    }

    /// The owner's wish for notifications through the relay (Settings). Only this starts relay registrations; the cleanup after
    /// a turn-off runs whatever it says (R09).
    var relayWanted: Bool { UserDefaults.standard.bool(forKey: Self.pushRelayEnabledKey) }

    /// Registers the stored push token with every machine, with the notification types the user chose.
    func registerStoredToken() async {
        guard let token = apnsToken else { return }
        let types = NotificationPreferences().enabled
        await model.registerPush(apnsToken: token, environment: apnsEnvironment, notifications: types)
        // Read after the await: a turn-off meanwhile has set the wish to off, and the model's one relay owner runs this sync
        // after any relay work asked for before it (R10).
        if relayWanted { await syncRelay() }
    }

    /// The push relay of this build (build setting FARDESK_PUSH_RELAY_URL); nil when the build has none.
    var relayURL: URL? {
        (Bundle.main.object(forInfoDictionaryKey: "FardeskPushRelayURL") as? String).flatMap { $0.isEmpty ? nil : URL(string: $0) }
    }

    /// Registers this phone at the relay for every computer in relay mode, and hands each computer its key.
    @discardableResult
    func syncRelay() async -> RelayReport {
        guard let relayURL, let token = apnsToken else { return RelayReport(failures: ["This phone has no push address yet. Allow notifications first."]) }
        let setup = RelaySetup(
            relayURL: relayURL, apnsToken: token, environment: apnsEnvironment,
            notifications: NotificationPreferences().enabled, vault: .shared()
        )
        return await model.startRelayPush(setup)
    }

    /// Turns the relay off: the wish goes off first, so no automatic sync starts from here on, then every registration of this
    /// phone is ended. What cannot be ended yet stays for `resumeRelayCleanup` (the report and `model.relayCleanup` say so).
    @discardableResult
    func stopRelay() async -> RelayReport {
        UserDefaults.standard.set(false, forKey: Self.pushRelayEnabledKey)
        return await model.stopRelayPush(vault: .shared())
    }

    /// Finishes the registrations a turn-off could not end yet (Retry in Settings). Turns nothing on.
    @discardableResult
    func resumeRelayCleanup() async -> RelayReport {
        await model.resumeRelayCleanup(vault: .shared())
    }

    private static func configuration() -> AppModelConfiguration {
        var support = URL.applicationSupportDirectory.appending(path: "Fardesk", directoryHint: .isDirectory)
        var tokenService = keychainService
        // UI tests (`DebugFlags`, all off in a Release build): a clean install on a fresh directory and an empty keychain
        // service, so the paired state the other tests rely on stays untouched.
        if DebugFlags.cleanStart {
            support = FileManager.default.temporaryDirectory.appending(path: "fardesk-clean-\(UUID().uuidString)", directoryHint: .isDirectory)
            tokenService += ".cleanstart"
        }
        // The hub is "down" (requests go nowhere) while the app stays logged in as before.
        let hubTransport = DebugFlags.hubDown ? URL(string: "http://127.0.0.1:9") : nil
        var tailscaleIsOn: @Sendable () -> Bool = TailscaleInterface.isUp
        // The simulator shares the host network, so Tailscale is declared.
        switch DebugFlags.tailscale {
        case "on": tailscaleIsOn = { true }
        case "off": tailscaleIsOn = { false }
        default: break
        }
        // A hub that is not there.
        let hub = DebugFlags.hubOverride.flatMap(hubLink(from:))
        return AppModelConfiguration(
            machinesFile: MachineListFile(url: support.appending(path: "machines.json")),
            tokens: .keychain(service: tokenService),
            cache: OfflineCache(directory: support.appending(path: "cache", directoryHint: .isDirectory)),
            deviceName: deviceName,
            machineMirror: MachineListMirror(service: tokenService),
            tailscaleIsOn: tailscaleIsOn,
            telemetryFile: support.appending(path: "telemetry-queue.json"),
            hub: hub,
            hubTransport: hubTransport,
            machineOrderFile: MachineOrderFile(url: support.appending(path: "machine-order.json")),
            // The composer drafts, next to the cache in the app's own container; never synced or shared (#194).
            drafts: DraftFolder(directory: support.appending(path: "drafts", directoryHint: .isDirectory)),
            // The messages no computer took yet, next to the drafts, so a killed app or a reboot loses none (#261).
            outbox: DraftFolder(directory: support.appending(path: "outbox", directoryHint: .isDirectory)),
            // Fix it tells the helper which kind of device asked (#560).
            devicePlatform: devicePlatform
        )
    }

    private static var devicePlatform: DevicePlatform {
        #if os(iOS)
        UIDevice.current.userInterfaceIdiom == .pad ? .tablet : .phone
        #else
        .mac
        #endif
    }

    private static func hubLink(from text: String) -> HubLink? {
        guard let url = URL(string: text), MachineAddress.isAllowed(url) else { return nil }
        return HubLink(url: url)
    }

    private static var deviceName: String {
        #if os(iOS)
        UIDevice.current.name
        #else
        Host.current().localizedName ?? "Mac"
        #endif
    }
}

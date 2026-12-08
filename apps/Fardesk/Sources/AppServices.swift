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
    /// The one chat search index of the real model, made at launch and kept current with its chats.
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
        searchFeed = try? SearchFeed.following(model)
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
        if Self.isDemoLaunch {
            // Screenshots with invented data: straight into the demo, the real model never starts. Starting it reads
            // the pairing token from the keychain, and an unsigned Debug build waits there on the keychain's access
            // check before any window exists (seen 2026-11-24 with the Mac screenshot tool).
            demo.enter()
        } else {
            Task { await model.start() }
        }
    }

    /// Launch argument `-FardeskDemo YES` (Debug builds only).
    private static var isDemoLaunch: Bool {
        #if DEBUG
        UserDefaults.standard.bool(forKey: "FardeskDemo")
        #else
        false
        #endif
    }

    private static func startWatchdog(reporting model: AppModel) {
        let log = HangLog(url: URL.applicationSupportDirectory.appending(path: "Fardesk/hangs.jsonl"))
        for hang in log.takeAll() {
            model.recordEvent("hang", "main thread blocked at \(hang.breadcrumb) (\(hang.at.formatted(.iso8601)))", since: Date(timeIntervalSinceNow: -hang.seconds))
        }
        var note: String?
        #if DEBUG
        if UserDefaults.standard.bool(forKey: "FardeskUITest") { note = "UI test run: XCUITest element queries run on the main thread" }
        #endif
        Watchdog(log: log, note: note).start()
        #if DEBUG
        let blocked = UserDefaults.standard.double(forKey: "FardeskBlockMain")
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

    /// Registers the stored push token with every machine, with the notification types the user chose.
    func registerStoredToken() async {
        guard let token = apnsToken else { return }
        let types = NotificationPreferences().enabled
        await model.registerPush(apnsToken: token, environment: apnsEnvironment, notifications: types)
        if UserDefaults.standard.bool(forKey: Self.pushRelayEnabledKey) { await syncRelay() }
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

    /// Ends every relay registration of this phone and removes the keys.
    func stopRelay() async {
        await model.stopRelayPush(vault: .shared())
        UserDefaults.standard.set(false, forKey: Self.pushRelayEnabledKey)
    }

    private static func configuration() -> AppModelConfiguration {
        var support = URL.applicationSupportDirectory.appending(path: "Fardesk", directoryHint: .isDirectory)
        var tokenService = keychainService
        #if DEBUG
        // UI tests: a clean install on a fresh directory and an empty keychain service, so the paired state the
        // other tests rely on stays untouched (launch argument -FardeskCleanStart YES).
        if UserDefaults.standard.bool(forKey: "FardeskCleanStart") {
            support = FileManager.default.temporaryDirectory.appending(path: "fardesk-clean-\(UUID().uuidString)", directoryHint: .isDirectory)
            tokenService += ".cleanstart"
        }
        #endif
        var hubTransport: URL?
        #if DEBUG
        // UI tests: the hub is "down" (requests go nowhere) while the app stays logged in as before.
        if UserDefaults.standard.bool(forKey: "FardeskHubDown") { hubTransport = URL(string: "http://127.0.0.1:9") }
        #endif
        var tailscaleIsOn: @Sendable () -> Bool = TailscaleInterface.isUp
        #if DEBUG
        // UI tests: the simulator shares the host network, so Tailscale is declared by launch argument -FardeskTailscale on|off.
        switch UserDefaults.standard.string(forKey: "FardeskTailscale") {
        case "on": tailscaleIsOn = { true }
        case "off": tailscaleIsOn = { false }
        default: break
        }
        #endif
        var hub: HubLink?
        #if DEBUG
        // UI tests point the app at a hub that is not there (launch argument -FardeskHubOverride "<http url>").
        if let override = UserDefaults.standard.string(forKey: "FardeskHubOverride") { hub = hubLink(from: override) }
        #endif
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
            outbox: DraftFolder(directory: support.appending(path: "outbox", directoryHint: .isDirectory))
        )
    }

    #if DEBUG
    private static func hubLink(from text: String) -> HubLink? {
        guard let url = URL(string: text), MachineAddress.isAllowed(url) else { return nil }
        return HubLink(url: url)
    }
    #endif

    private static var deviceName: String {
        #if os(iOS)
        UIDevice.current.name
        #else
        Host.current().localizedName ?? "Mac"
        #endif
    }
}

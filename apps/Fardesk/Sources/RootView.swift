import FardeskStore
import SwiftUI

struct RootView: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    @Environment(\.scenePhase) private var scenePhase
    @State private var isStopped = false
    @State private var launchFinished = false

    var body: some View {
        Group {
            switch model.phase {
            case .launching: LaunchView()
            case .ready: MachinesView()
            case .loggedOut, .loggingIn: OnboardingView()
            }
        }
        .frame(maxWidth: DebugFlags.width.map { CGFloat($0) })
        .shrinksPicturesOnMemoryWarning()
        .task(id: model.phase) { await finishLaunch() }
        .onChange(of: model.phase) { _, phase in
            coordinator.reset()
            if !model.isDemo { PlatformPush.phaseChanged(to: phase, model: model) }
            if phase == .ready, !model.isDemo { AppServices.shared.lock.offerIfDue() }
        }
        .onChange(of: scenePhase) { _, phase in
            model.noteActivity(phase == .active ? .active : .away)
            if phase == .background { PictureMemory.shrink() }
            guard model.phase == .ready else { return }
            if phase == .background {
                stopForBackground()
                isStopped = true
            } else if phase == .active, isStopped {
                isStopped = false
                Task { await model.start() }
            }
        }
    }

    /// Going to the background returns at once: the cache is written on its own queue, and iOS is asked for the
    /// moment that write needs, so the last rows are on disk when the app is suspended. A message that is on its way
    /// keeps the app awake until its answer came (at most `AppModel.sendsOnTheirWayWait`): it is not frozen half way.
    private func stopForBackground() {
        #if os(iOS)
        // iOS may give less time than the wait for sends (after many background entries, in low power mode). Its
        // expiration handler ends the task then, so the app is suspended instead of killed (#344).
        let grant = BackgroundGrant()
        let task = UIApplication.shared.beginBackgroundTask(withName: "Fardesk writes its cache") {
            MainActor.assumeIsolated { grant.finish() }
        }
        grant.started { UIApplication.shared.endBackgroundTask(task) }
        model.stop()
        let writer = model.cacheWriter
        let drafts = model.drafts.writer
        let outbox = model.outboxKeeper.writer
        let model = model
        Task.detached {
            writer.flush()
            drafts.flush()
            outbox.flush()
            await model.sendsOnTheirWayEnd()
            await grant.finish()
        }
        #else
        model.stop()
        #endif
    }

    /// Runs once, the moment the phase first leaves `.launching`: the task restarts on every phase change, no polling.
    private func finishLaunch() async {
        guard model.phase != .launching, !launchFinished else { return }
        launchFinished = true
        if !model.isDemo { PlatformPush.phaseChanged(to: model.phase, model: model) }
        #if DEBUG
        if model.phase != .ready, let link = DebugFlags.pairLink {
            await model.pair(link: link)
        }
        try? await Task.sleep(for: .seconds(1))
        showDebugScreen()
        #if os(macOS)
        DebugSnapshot.runIfAsked()
        #endif
        #endif
    }

    #if DEBUG
    /// Launch argument `-FardeskScreen new|settings|info`, `-FardeskOpenSession <id prefix>` (with `-FardeskScreen terminal` for the terminal sheet) opens that sheet, for screenshots without clicking.
    private func showDebugScreen() {
        switch DebugFlags.screen {
        case "new": coordinator.showsNewSession = true
        case "settings": coordinator.showsSettings = true
        default: break
        }
        guard let prefix = DebugFlags.openSession else { return }
        for machine in model.state.machines {
            guard let session = machine.sessions.first(where: { $0.id.hasPrefix(prefix) }) else { continue }
            coordinator.selection = SessionRef(machineID: machine.id, sessionID: session.id)
            if DebugFlags.screen == "terminal" {
                coordinator.terminalTarget = coordinator.selection
            }
            return
        }
    }
    #endif
}

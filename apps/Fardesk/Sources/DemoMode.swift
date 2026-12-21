import FardeskDemo
import FardeskSearch
import FardeskStore
import Observation
import SwiftUI

/// Demo mode: the app shows pretend machines and sessions (`FardeskDemo`), in a model and a coordinator of their own.
/// The real model stays exactly as it was, so leaving the demo returns to what the app showed before (the onboarding on a
/// clean install). Nothing in the demo is saved, sent or connected.
@MainActor
@Observable
final class DemoMode {
    @MainActor
    struct Running: Identifiable {
        let id = UUID()
        let model: AppModel
        let coordinator = SessionCoordinator()
        /// The chat search over the demo's chats (its own index, like its own model). An index that did not open is said
        /// by the feed and can be opened again from the list (#534).
        let searchFeed: SearchFeed?
    }

    private(set) var running: Running?
    private(set) var failure: String?

    func enter() {
        guard running == nil else { return }
        do {
            var trouble = DemoTrouble(
                refuseFirstSend: DebugFlags.refuseFirstSend, slowUploads: DebugFlags.slowUploads,
                slowPictures: DebugFlags.slowPictures, failPictures: DebugFlags.failPictures
            )
            trouble.failFirstStart = DebugFlags.failFirstStart
            trouble.manyAgents = DebugFlags.manyAgents
            trouble.slowOlderRows = DebugFlags.slowOlderRows
            trouble.onCall = { name in Task { @MainActor in TapClock.count("demo.\(name)") } }
            let world = try DemoWorld(
                longChatRows: DebugFlags.longChatRows, olderChats: DebugFlags.olderChats, trouble: trouble, oneComputer: DebugFlags.demoOneComputer,
                computers: DebugFlags.demoComputers
            )
            let model = AppModel.makeDemo(world: world, firstPageRows: DebugFlags.firstPageRows, draftsFolder: Self.keptDraftsFolder)
            model.demoActionsAllowed = Self.isDemoActionsLaunch
            let feed = SearchFeed.following(model)
            model.searchRepairer = feed.repairer()
            running = Running(model: model, searchFeed: feed)
            failure = nil
            Task { await model.start() }
        } catch {
            failure = error.localizedDescription
        }
    }

    func leave() {
        running?.model.endDemo()
        running = nil
    }

    /// `-FardeskDemoDrafts keep` (Debug only): the demo's drafts live in one folder that outlives a restart, so the draft
    /// tour finds its draft after relaunching the app; `fresh` empties the folder first. Otherwise they go with the demo.
    private static var keptDraftsFolder: URL? {
        guard let mode = DebugFlags.demoDrafts else { return nil }
        let folder = FileManager.default.temporaryDirectory.appending(path: "fardesk-demo-drafts", directoryHint: .isDirectory)
        if mode == "fresh" { try? FileManager.default.removeItem(at: folder) }
        return folder
    }

    /// Launch argument `-FardeskDemoActions YES` (Debug builds only): the flow tour walks whole flows in the demo, so
    /// its buttons act on the pretend machines instead of being greyed. A shipped demo never acts.
    private static var isDemoActionsLaunch: Bool {
        #if DEBUG
        DebugFlags.demoActions
        #else
        false
        #endif
    }
}

/// The demo notice is content, never an overlay on the navigation bar or toolbar (ticket #98): the first row of the
/// sessions list, with the way out (`DemoNoticeRow`). `DemoNoticeLine` is the same sentence without the button, for a
/// screen without a list. One sentence in one style, plain body text, so it grows with Dynamic Type and wraps.
private struct DemoNoticeText: View {
    var body: some View {
        Text("Demo: sample data, nothing leaves this device.")
            .font(.body.weight(.semibold))
            .foregroundStyle(.primary)
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct DemoNoticeRow: View {
    @Environment(DemoMode.self) private var demo

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            DemoNoticeText().accessibilityIdentifier("demo-tag")
            Button("Leave demo") { demo.leave() }
                .buttonStyle(.fardeskSecondary)
                .accessibilityIdentifier("demo-leave")
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("demo-notice")
    }
}

struct DemoNoticeLine: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if model.isDemo {
            DemoNoticeText()
                .padding(.horizontal, 16)
                .padding(.vertical, 8)
                .accessibilityIdentifier("demo-notice-line")
        }
    }
}

/// The one place that greys out what does nothing in the demo: `AppModel.isAvailable` (unit tested) decides.
private struct DemoDisabled: ViewModifier {
    @Environment(AppModel.self) private var model
    let feature: AppFeature

    func body(content: Content) -> some View {
        let available = model.isAvailable(feature)
        // Faded as well as disabled: the app's own button styles do not grey themselves, and the owner wants to see at a
        // glance what the demo cannot do.
        content.disabled(!available).opacity(available ? 1 : 0.4)
    }
}

extension View {
    /// Disabled and faded while the demo runs and `feature` needs a real machine or device.
    func disabledInDemo(_ feature: AppFeature) -> some View { modifier(DemoDisabled(feature: feature)) }
}

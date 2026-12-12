import FardeskStore
import Observation
import SwiftUI

/// DEBUG-only launch arguments that each take ONE thing away from the logged-in Machines screen, to find which one
/// keeps the layout from settling. In a Release build every flag is false and the screen is the normal one.
enum DebugFlags {
    static let inlineTitle = flag("FardeskInlineTitle")
    static let noTimeline = flag("FardeskNoTimeline")
    static let noHubRow = flag("FardeskNoHubRow")
    static let noToolbar = flag("FardeskNoToolbar")
    static let stack = flag("FardeskStack")
    static let plainList = flag("FardeskPlainList")

    /// `-FardeskWidth 320` lays the whole app out that many points wide: a phone with Display Zoom is 320 pt wide, and
    /// every header and row must fit there (the owner's phone is one). Nil in a Release build.
    static let width: Double? = {
        #if DEBUG
        let points = UserDefaults.standard.double(forKey: "FardeskWidth")
        return points > 0 ? points : nil
        #else
        return nil
        #endif
    }()

    /// `-FardeskLongChat 400` puts that many extra rows in front of the demo's "your turn" chat, for the scroll tests.
    /// Zero in a Release build.
    static let longChatRows = number("FardeskLongChat")

    /// `-FardeskOlderChats 12` adds that many stopped chats to the demo's Studio, so its Older chats screen has chats to
    /// search. Zero in a Release build.
    static let olderChats = number("FardeskOlderChats")

    /// `-FardeskDemoOneComputer YES`: the demo lists only the Studio, with no hub, so the flow tour sees a single computer
    /// with its own Coordinator. Off in a Release build.
    static let demoOneComputer = flag("FardeskDemoOneComputer")

    /// `-FardeskDemoComputers studio,laptop,notontailscale`: the demo lists only the computers with these keys of its
    /// world file, in this order (the chip row tests with three and four computers). Empty in a Release build.
    static let demoComputers: [String] = text("FardeskDemoComputers")?.split(separator: ",").map(String.init) ?? []

    /// The composer tests: `-FardeskComposerPictures 2` attaches that many demo pictures when the composer appears,
    /// `-FardeskComposerPicturesOnFocus 2` a second after the reply field took the focus (keyboard first, then the
    /// pictures), and `-FardeskHoldSkeleton YES` keeps the feed on its loading skeleton. Off in a Release build.
    static let composerPictures = number("FardeskComposerPictures")
    static let composerPicturesOnFocus = number("FardeskComposerPicturesOnFocus")
    static let holdsSkeleton = flag("FardeskHoldSkeleton")

    /// The failed and uploading messages of the flow tour (#185): `-FardeskRefuseFirstSend YES` makes the demo refuse the
    /// first send of each message, `-FardeskSlowUploads YES` lets a demo upload take six seconds. Off in a Release build.
    static let refuseFirstSend = flag("FardeskRefuseFirstSend")
    static let slowUploads = flag("FardeskSlowUploads")

    /// The new chat of the flow tour (#216, #217): `-FardeskFailFirstStart YES` makes the demo's first start of a chat fail
    /// with readable words, `-FardeskManyAgents YES` lists Claude, Codex and Pi on the demo's Studio. The demo's calls
    /// that the tour counts show as `tapclock-demo.new` and `tapclock-demo.name`. Off in a Release build.
    static let failFirstStart = flag("FardeskFailFirstStart")
    static let manyAgents = flag("FardeskManyAgents")

    /// The store pictures: `-FardeskStorePictures YES` leaves the demo notice and
    /// the "Leave demo" rows out, so a picture shows the app as it looks with real computers. Off in a Release build.
    static let storePictures = flag("FardeskStorePictures")

    /// The pictures of the flow tour (#197): `-FardeskSlowPictures YES` makes a stored demo picture arrive after four
    /// seconds (its blur shows meanwhile), `-FardeskFailPictures YES` never hands it out (the blur stays, with the
    /// broken-picture symbol). Either one starts with empty picture caches, so the picture is really fetched. Off in a
    /// Release build.
    static let slowPictures = flag("FardeskSlowPictures")
    static let failPictures = flag("FardeskFailPictures")

    /// The older rows of the flow tour (round 12 row 2.8): `-FardeskSlowOlderRows YES` makes a demo page of older rows
    /// arrive after six seconds, so the screen can be read and scrolled while the load is on its way. Off in a
    /// Release build.
    static let slowOlderRows = flag("FardeskSlowOlderRows")

    /// `-FardeskFirstPage 2000` makes the demo's first page of a chat that many rows, so the baseline test holds a
    /// whole long chat without tapping "Load earlier" forty times. The default (50) in a Release build.
    static let firstPageRows: Int = {
        #if DEBUG
        let rows = UserDefaults.standard.integer(forKey: "FardeskFirstPage")
        return rows > 0 ? rows : AppModelConfiguration.defaultFirstPageRows
        #else
        AppModelConfiguration.defaultFirstPageRows
        #endif
    }()

    /// The composer of row 5.2 (#194): `-FardeskComposerBanner quote` (or `edit`) shows a demo banner above every reply
    /// field; `-FardeskDemoDrafts keep` keeps the demo's drafts in one folder that outlives a restart of the app, and
    /// `fresh` empties that folder first (the draft tour). Nil in a Release build.
    static let composerBanner = text("FardeskComposerBanner")
    static let demoDrafts = text("FardeskDemoDrafts")

    /// Screenshots and the flow tour: `-FardeskDemo YES` goes straight into the demo (the real model never starts),
    /// `-FardeskDemoActions YES` lets the demo's buttons act on the pretend machines. Off in a Release build.
    static let demo = flag("FardeskDemo")
    static let demoActions = flag("FardeskDemoActions")

    /// UI tests: `-FardeskCleanStart YES` a clean install on a fresh folder and keychain service, `-FardeskHubDown YES`
    /// a hub whose requests go nowhere, `-FardeskTailscale on|off` Tailscale declared (the simulator shares the host
    /// network), `-FardeskHubOverride <http url>` a hub that is not there, `-FardeskUITest YES` a note in the hang log.
    /// Off in a Release build.
    static let cleanStart = flag("FardeskCleanStart")
    static let hubDown = flag("FardeskHubDown")
    static let tailscale = text("FardeskTailscale")
    static let hubOverride = text("FardeskHubOverride")
    static let uiTest = flag("FardeskUITest")

    /// `-FardeskBlockMain 4` blocks the main thread that many seconds after launch, to see the watchdog report it.
    /// Zero in a Release build.
    static let blockMainSeconds = decimal("FardeskBlockMain")

    /// `-FardeskNoExtensionSync YES` leaves the widget and Live Activity writer unwired, `-FardeskNoPushPrompt YES`
    /// keeps the notification prompt off a fresh simulator's first screen. Off in a Release build.
    static let noExtensionSync = flag("FardeskNoExtensionSync")
    static let noPushPrompt = flag("FardeskNoPushPrompt")

    /// Screens without clicking: `-FardeskPairLink <link>` pairs at launch, `-FardeskScannedLink <link>` acts as the
    /// scanned code, `-FardeskScreen new|settings|info|terminal` opens that sheet, `-FardeskOpenSession <id prefix>`
    /// opens that chat. Nil in a Release build.
    static let pairLink = text("FardeskPairLink")
    static let scannedLink = text("FardeskScannedLink")
    static let screen = text("FardeskScreen")
    static let openSession = text("FardeskOpenSession")

    /// The Mac snapshot tool: `-FardeskSnapshotTo <png path>` writes the window there and quits,
    /// `-FardeskSnapshotSize 1180x900` sizes the window first. Nil in a Release build.
    static let snapshotTo = text("FardeskSnapshotTo")
    static let snapshotSize = text("FardeskSnapshotSize")

    private static func text(_ key: String) -> String? {
        #if DEBUG
        UserDefaults.standard.string(forKey: key)
        #else
        nil
        #endif
    }

    private static func flag(_ key: String) -> Bool {
        #if DEBUG
        UserDefaults.standard.bool(forKey: key)
        #else
        false
        #endif
    }

    private static func number(_ key: String) -> Int {
        #if DEBUG
        UserDefaults.standard.integer(forKey: key)
        #else
        0
        #endif
    }

    private static func decimal(_ key: String) -> Double {
        #if DEBUG
        UserDefaults.standard.double(forKey: key)
        #else
        0
        #endif
    }
}

/// The one clock of the session list: relative times ("3 min ago") and dimming read `now` from here, and it
/// moves every `period` seconds, so the list has one timer instead of one per row (none with `-FardeskNoTimeline`).
@MainActor
@Observable
final class SharedClock {
    static let period: Duration = .seconds(30)

    private(set) var now = Date()

    /// Ticks until the calling task is cancelled (the list's `.task`).
    func run() async {
        now = Date()
        guard !DebugFlags.noTimeline else { return }
        while !Task.isCancelled {
            try? await Task.sleep(for: Self.period)
            guard !Task.isCancelled else { return }
            now = Date()
        }
    }
}

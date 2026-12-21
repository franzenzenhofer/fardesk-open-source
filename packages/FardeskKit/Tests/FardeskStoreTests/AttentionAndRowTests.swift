import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

/// The 4.1 rules of docs/design/STATES.md: every "needs you" opens on something to act on, the row edge says what is
/// live, a stopped chat offers its three ways on, Fix it runs where it can.
struct AttentionAndRowTests {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    // MARK: Attention

    @Test func everyWaitingSessionWithoutARequestCardGetsACard() throws {
        let terminal = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal", "summary": "Needs you at the computer: trust prompt"])
        #expect(AttentionCard.resolve(session: terminal, feedShowsRequest: false) == .atComputer(dialog: "trust prompt"))
        let bare = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal", "summary": "Needs you at the computer"])
        #expect(AttentionCard.resolve(session: bare, feedShowsRequest: false) == .atComputer(dialog: "A question is open in its terminal."))
        let noReason = try Fixtures.session("waitingPermission", overriding: ["waitingFor": NSNull()])
        #expect(AttentionCard.resolve(session: noReason, feedShowsRequest: false) != nil)
        let permission = try Fixtures.session("waitingPermission")
        #expect(AttentionCard.resolve(session: permission, feedShowsRequest: false) == .loadingRequest("Loading the approval..."))
        let question = try Fixtures.session("waitingQuestion")
        #expect(AttentionCard.resolve(session: question, feedShowsRequest: false) == .loadingRequest("Loading the question it waits for..."))
    }

    @Test func noExtraCardWhenTheFeedShowsTheRequestOrNothingWaits() throws {
        #expect(AttentionCard.resolve(session: try Fixtures.session("waitingPermission"), feedShowsRequest: true) == nil)
        for name in ["working", "idleResume", "endedTakeover"] {
            #expect(AttentionCard.resolve(session: try Fixtures.session(name), feedShowsRequest: false) == nil, "\(name)")
        }
    }

    @Test func aRefreshDropsCachedRequestsTheDaemonNoLongerLists() throws {
        let text = try Fixtures.activity("assistant")
        let pending = try Fixtures.activity("permissionPending")
        var feed = SessionFeed(page: try Fixtures.page(items: [text, pending], nextBefore: nil))
        #expect(feed.pendingRequests.count == 1)
        let changed = feed.refresh(with: try Fixtures.page(items: [text], nextBefore: nil))
        #expect(changed)
        #expect(feed.pendingRequests.isEmpty, "an answered request leaves no card behind")
        #expect(feed.activities.map(\.id) == [text.id])
    }

    // MARK: Background work

    @Test func aFinishedTurnWithBackgroundJobsStillSaysWorking() throws {
        let session = try Fixtures.session("idleBackground")
        #expect(session.status == .idle && session.background == 2)
        let presentation = SessionPresentation(session: session, now: now)
        #expect(presentation.statusLabel == "Your turn · 2 jobs running")
        let glyph = SessionRowGlyph(session: session)
        #expect(glyph.symbolName == "ellipsis.circle" && glyph.tint == .ok)
        let done = try Fixtures.session("idleResume")
        #expect(done.background == 0 && SessionPresentation(session: done, now: now).statusLabel == "Your turn")
    }

    // MARK: List row (owner design kit 2026-11-22)

    private let noLabel: [String: any Sendable] = ["label": ["name": NSNull(), "color": NSNull(), "pinned": false] as [String: any Sendable]]

    @Test func aRunningOrFinishedTurnLeadsWithItsHighlightedWordsAndOtherStatesDoNot() throws {
        let now = Date()
        let mine = SessionRowModel(session: try Fixtures.session("idleResume", overriding: ["summary": "I also told the assistant session"]), now: now)
        #expect(mine.lead == .yourTurn)
        #expect(mine.preview == "Your turn · I also told the assistant session")
        #expect(mine.previewAfterLead == " · I also told the assistant session")
        let bare = SessionRowModel(session: try Fixtures.session("idleResume", overriding: ["summary": ""]), now: now)
        #expect(bare.lead == .yourTurn && bare.previewAfterLead.isEmpty)
        let jobs = SessionRowModel(session: try Fixtures.session("idleBackground"), now: now)
        #expect(jobs.lead == .jobsRunning(2))
        #expect(jobs.preview.hasPrefix("Your turn · 2 jobs running"))
        #expect(jobs.previewAfterLead == String(jobs.preview.dropFirst("Your turn · 2 jobs running".count)))
        let one = SessionRowModel(session: try Fixtures.session("idleBackground", overriding: ["background": 1]), now: now)
        #expect(one.lead == .jobsRunning(1) && one.preview.hasPrefix("Your turn · 1 job running"))
        let running = SessionRowModel(session: try Fixtures.session("working"), now: now)
        #expect(running.lead == .working && running.preview.hasPrefix("Working"))
        #expect(running.previewAfterLead == String(running.preview.dropFirst("Working".count)))
        for name in ["waitingQuestion", "endedTakeover"] {
            let row = SessionRowModel(session: try Fixtures.session(name), now: now)
            #expect(row.lead == nil, "\(name)")
            #expect(row.previewAfterLead == row.preview, "\(name)")
        }
        #expect(SessionRowModel(session: try Fixtures.session("idleResume"), now: now, pending: .ending).lead == nil)
    }

    @Test func eachStateHasItsOwnBadge() throws {
        let badges = try ["working", "idleBackground", "waitingPermission", "waitingTerminal", "idleResume", "endedTakeover"]
            .map { SessionBadge(session: try Fixtures.session($0)) }
        #expect(badges == [.working, .background, .needsYou, .needsYou, .yourTurn, .stopped])
    }

    @Test func thePictureIsGreyOnlyWhileTheChatIsStopped() {
        let grey = SessionBadge.allCases.filter { !$0.showsPictureInColour }
        #expect(grey == [.stopped])
    }

    @Test func thePreviewIsTheStateWordThenTheNewestLineOnOneLine() throws {
        let session = try Fixtures.session("working", overriding: ["summary": "After that\nI'll fix\n\nthe tasks file"])
        let row = SessionRowModel(session: session, now: now)
        #expect(row.preview == "Working · After that I'll fix the tasks file")
        #expect(SessionRowModel(session: try Fixtures.session("endedTakeover"), now: now).preview == "Stopped", "no dot without a line")
    }

    @Test func runningRowsLeaveTheTimeOutTheOthersShowIt() throws {
        #expect(SessionRowModel(session: try Fixtures.session("working"), now: now).time == nil)
        #expect(SessionRowModel(session: try Fixtures.session("idleBackground"), now: now).time == nil)
        for name in ["idleResume", "endedTakeover", "waitingQuestion"] {
            #expect(SessionRowModel(session: try Fixtures.session(name), now: now).time != nil, "\(name)")
        }
    }

    @Test func voiceOverReadsTitleAgentStateTimeAndPin() throws {
        let pinned: [String: any Sendable] = ["label": ["name": "Workshop", "color": NSNull(), "pinned": true] as [String: any Sendable]]
        let row = SessionRowModel(session: try Fixtures.session("endedTakeover", overriding: pinned), now: now)
        #expect(row.pinned)
        #expect(row.accessibilityLabel == "Workshop, Claude, Stopped, \(try #require(row.time)), Pinned")
    }

    @Test func automaticColoursShowOnlyWhenSwitchedOn() throws {
        let auto = noLabel.merging(["autoColor": "#1AA1FB"]) { a, _ in a }
        let session = try Fixtures.session("working", overriding: auto)
        #expect(session.shownColor(automatic: false) == nil)
        #expect(session.shownColor(automatic: true) == (try #require(LabelColor(hex: "#1AA1FB"))))
    }

    // MARK: Stopped chat footer

    @Test func aStoppedChatSaysHowLongItStopped() throws {
        let session = try Fixtures.session("endedTakeover", overriding: ["updatedAt": "2027-01-15T06:00:00Z", "contextTokens": NSNull()])
        let line = StoppedFooter.statusLine(session, now: try #require(ISO8601DateFormatter().date(from: "2027-01-15T08:00:00Z")))
        #expect(line == "Stopped 2 h ago. Send a message to continue.")
    }

    @Test func aChatStoppedInTheMiddleSaysWhat() throws {
        let now = try #require(ISO8601DateFormatter().date(from: "2027-01-15T08:00:00Z"))
        let base: [String: any Sendable] = ["updatedAt": "2027-01-15T06:00:00Z", "contextTokens": NSNull()]
        let working = try Fixtures.session("endedTakeover", overriding: base.merging(["endedWhile": "working"]) { $1 })
        let waiting = try Fixtures.session("endedTakeover", overriding: base.merging(["endedWhile": "waiting"]) { $1 })
        #expect(SessionRowModel(session: working, now: now).preview == "Stopped while working")
        #expect(SessionRowModel(session: waiting, now: now).preview == "Stopped while waiting for you")
        #expect(SessionRowModel(session: working, now: now).badge == .stopped)
        #expect(StoppedFooter.statusLine(working, now: now) == "Stopped while working, 2 h ago. Send a message to continue.")
        #expect(StoppedFooter.statusLine(waiting, now: now) == "Stopped while waiting for you, 2 h ago. Send a message to continue.")
    }

    // MARK: Fix it

    @Test func fixItRunsOnTheSessionsComputerElseOnTheCoordinator() {
        let mac = UUID(), hub = UUID()
        func ways(_ machine: UUID?, online: Bool, hub: UUID?, hubOnline: Bool, coordinator: Bool = true) -> [FixItPlan] {
            FixItPlan.ways(helperMachine: machine, helperMachineOnline: online, hub: hub, hubOnline: hubOnline, coordinatorEnabled: coordinator)
        }
        #expect(ways(mac, online: true, hub: hub, hubOnline: true) == [.onMachine(mac), .onCoordinator(hub)],
                "the Coordinator is the next way when the helper on the computer does not start")
        #expect(ways(mac, online: false, hub: hub, hubOnline: true) == [.onCoordinator(hub)])
        #expect(ways(mac, online: false, hub: hub, hubOnline: false).isEmpty, "nothing answers: the repair waits")
        #expect(ways(mac, online: false, hub: hub, hubOnline: true, coordinator: false).isEmpty)
        #expect(ways(hub, online: false, hub: hub, hubOnline: false).isEmpty)
        #expect(ways(mac, online: false, hub: nil, hubOnline: false).isEmpty)
        #expect(ways(nil, online: false, hub: hub, hubOnline: true) == [.onCoordinator(hub)], "a repair with no computer of its own")
    }

    /// The coordinator gets everything it needs to make and set the picture itself, and nothing to change otherwise.
    @Test func theImageRequestNamesTheChatTheMachineAndTheTool() throws {
        let session = try Fixtures.session("idleResume")
        let prompt = ChatImageRequest.prompt(for: session, machineName: "Studio")
        #expect(prompt.contains(session.id) && prompt.contains("\"Studio\"") && prompt.contains(session.displayTitle))
        #expect(prompt.contains("set_session_image") && prompt.contains("no text") && prompt.contains("Do not change anything else"))
    }

    /// A chat of a family (#242) asks for the family look: its colour and motif, one detail varied, the other names listed.
    @Test func theImageRequestOfAFamilyChatKeepsTheFamilyLook() throws {
        let family = "5e1f0c9a3b7d2e48"
        let session = try Fixtures.session("idleResume", overriding: ["family": family])
        let sibling = try Fixtures.session("working", overriding: ["family": family])
        let stranger = try Fixtures.session("waitingQuestion")
        let prompt = ChatImageRequest.prompt(for: session, machineName: "Studio", kin: [session, sibling, stranger])
        let look = EmojiPicture.familyLook(family)
        #expect(prompt.contains("Keep the family motif and colour and vary one detail"))
        #expect(prompt.contains(String(format: "#%06X", look.backgroundHex)) && prompt.contains(look.emoji))
        #expect(prompt.contains("\"\(sibling.displayTitle)\"") && !prompt.contains(stranger.displayTitle))
        #expect(!prompt.contains("differs from the other chats"))
        let alone = ChatImageRequest.prompt(for: stranger, machineName: "Studio", kin: [session, sibling, stranger])
        #expect(alone.contains("differs from the other chats") && !alone.contains("family"))
    }

    @Test func replacingTheUsersOwnPictureSaysSoToTheCoordinator() throws {
        func prompt(_ label: [String: any Sendable]) throws -> String {
            ChatImageRequest.prompt(for: try Fixtures.session("idleResume", overriding: ["label": label]), machineName: "Studio")
        }
        let none: [String: any Sendable] = ["name": NSNull(), "color": NSNull(), "pinned": false]
        let own = try prompt(none.merging(["image": "0123456789abcdef", "imageSource": "user"]) { $1 })
        let ownUnmarked = try prompt(none.merging(["image": "0123456789abcdef"]) { $1 })
        let generated = try prompt(none.merging(["image": "0123456789abcdef", "imageSource": "auto"]) { $1 })
        let nothing = try prompt(none)
        #expect(own.contains("replaceUserChoice true") && own.contains("asks to replace"))
        #expect(ownUnmarked.contains("replaceUserChoice true"))
        // A picture asked for with a tap is the user's: without the word the computer stores it as automatic and the
        // list keeps its own default picture (owner's report, 2026-12-02: the spinner ended and nothing changed).
        #expect(generated.contains("replaceUserChoice true") && nothing.contains("replaceUserChoice true"))
        #expect(!generated.contains("asks to replace") && !nothing.contains("asks to replace"))
    }

    /// "Start fresh" takes everything of the stopped chat; the first message is typed in the new chat.
    @Test func startFreshFillsTheNewChatFromTheStoppedChat() throws {
        let stopped = try Fixtures.session("endedTakeover")
        let machine = UUID()
        let draft = NewSessionDraft.startingFresh(from: stopped, on: machine)
        #expect(draft.machineID == machine && draft.cwd == stopped.cwd && draft.homeName == stopped.home)
        #expect(draft.permissionMode == (stopped.permissionMode ?? .default) && draft.modelName == stopped.model)
        #expect(draft.canCreate, "no first message is needed to create it")
        #expect(draft.request(homeChoices: []).prompt == nil)
    }

    /// The fixing chat is named after the chat it fixes, so it is found again in the list.
    @Test func aFixItChatIsNamedAfterTheChatItFixes() throws {
        let stuck = try Fixtures.session("waitingTerminal", overriding: ["label": ["name": "Workshop", "color": NSNull(), "pinned": false] as [String: any Sendable]])
        #expect(FixItPlan.name(for: stuck) == "Fix it: Workshop")
        let long = try Fixtures.session("waitingTerminal", overriding: ["label": ["name": String(repeating: "x", count: 80), "color": NSNull(), "pinned": false] as [String: any Sendable]])
        #expect(FixItPlan.name(for: long).count == SessionLabelName.maxLength, "never longer than a name may be")
    }

    @Test func theFixItPromptNamesTheSessionAndForbidsProjectChanges() throws {
        let session = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal", "summary": "Needs you at the computer: trust prompt"])
        let local = FixItPlan.prompt(for: session, context: FixItContext(machineName: "Studio", remote: false))
        #expect(local.contains(session.id) && local.contains(session.cwd))
        #expect(local.contains("Needs you at the computer: trust prompt"))
        #expect(local.contains("Do not change any project files."))
        #expect(local.contains("It runs on this computer."))
        #expect(FixItPlan.prompt(for: session, context: FixItContext(machineName: "Studio", remote: true)).contains("\"Studio\""))
    }

    /// Owner, 2026-12-02: "Fix it must be more proactive in the prompt it generates." The helper's job is to get the chat
    /// going again: it allows a waiting permission unless it is one of a short list of risks, never chooses a question or
    /// a plan for the user, keeps the security rules, and looks again until the chat runs. The same for the Coordinator.
    @Test func theFixItPromptGetsTheChatGoingAgain() throws {
        let session = try Fixtures.session("waitingTerminal")
        let request = try #require(FixItPlan.request(try Fixtures.activity("permissionAtComputerTypable")))
        #expect(request.contains("Bash") && request.contains("swift test --parallel"), "the tool and the start of its command")
        for remote in [false, true] {
            let prompt = FixItPlan.prompt(for: session, context: FixItContext(machineName: "Studio", remote: remote, request: request))
            #expect(prompt.contains("The user wants this chat to go on now."))
            #expect(prompt.contains("do the work, do not only describe it"))
            #expect(prompt.contains(request), "the request the app shows, to compare with the screen")
            #expect(prompt.contains("then allow it"))
            for risk in ["delete or overwrite data outside", "push or publish", "send a message or mail", "spend money", "system or account settings"] {
                #expect(prompt.contains(risk), "the exception \(risk)")
            }
            #expect(prompt.contains("A question or a plan waits: do not choose for the user"))
            #expect(prompt.contains("interrupt a hung tool call"))
            #expect(prompt.contains("which setting or rule would stop it"))
            #expect(prompt.contains(FixItPlan.neverBlind) && prompt.contains("Do not change any project files."))
            #expect(prompt.contains("look again and make sure of it yourself") && prompt.contains("the chat runs or waits only for a choice"))
            #expect(prompt.contains("what was wrong and what you did"))
        }
        #expect(!FixItPlan.prompt(for: session, context: FixItContext(machineName: "Studio", remote: false)).contains("The request the app shows"))
    }

    @Test func theFixItPromptNamesEveryKindOfWaitingRequest() throws {
        #expect(FixItPlan.request(try Fixtures.activity("planAtComputer")) == "a plan to approve (Ready to code?)")
        #expect(FixItPlan.request(try Fixtures.activity("questionAtComputerTypable")) == "a question: Which export format should I use?")
        #expect(FixItPlan.request(try Fixtures.activity("dialogColdResumePending")) == "a dialog of Claude Code (cold_resume_quota)")
        #expect(FixItPlan.request(try Fixtures.activity("user")) == nil)
        let long = try Fixtures.decode(Activity.self, "Activity", "permissionPending", overriding: ["summary": String(repeating: "y", count: 900)])
        #expect(try #require(FixItPlan.request(long)).count < 300, "only the start of a long command")
    }
}

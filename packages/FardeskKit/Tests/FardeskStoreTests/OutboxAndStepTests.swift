import FardeskFixtures
import FardeskModels
import FardeskStore
import Foundation
import Testing

struct OutboxAndStepTests {
    private let ref = SessionRef(machineID: UUID(), sessionID: "s1")

    @Test func aMessageIsQueuedThenSendingThenSentWithItsWords() {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "hello"), to: ref, kind: .reply, at: Date())
        #expect(outbox.pending(for: ref).first?.statusLabel == "Queued")
        #expect(outbox.pending(for: ref).first?.symbolName == "clock")
        outbox.set(id, .sending)
        #expect(outbox.message(id)?.statusLabel == "Sending..." && outbox.message(id)?.isInFlight == true)
        outbox.set(id, .sent)
        #expect(outbox.message(id)?.statusLabel == "Sent" && outbox.message(id)?.symbolName == "checkmark")
        outbox.set(id, .failed("no route"))
        #expect(outbox.message(id)?.statusLabel == "Not sent: no route" && outbox.message(id)?.canRetry == true)
        outbox.set(id, .queued(waitingFor: "Linux"))
        #expect(outbox.message(id)?.statusLabel == "Queued - waiting for Linux")
        outbox.set(id, .queued(waitingFor: PendingMessage.afterEarlier))
        #expect(outbox.message(id)?.statusLabel == "Queued - goes after the message above")
        outbox.set(id, .queued(waitingFor: PendingMessage.slowLink))
        #expect(outbox.message(id)?.statusLabel == "Queued - slow connection, trying again")
        #expect(outbox.queued(on: ref.machineID).count == 1, "it is still queued and goes out again by itself")
        #expect(outbox.queued(on: ref.machineID).count == 1)
        #expect(outbox.queued(on: UUID()).isEmpty)
    }

    @Test func aTranscriptRowThatRepeatsTheMessageIsShownOnceAsGotIt() throws {
        var outbox = Outbox()
        let sentAt = Date()
        let id = outbox.add(OutgoingMessage(text: "fix the tests"), to: ref, kind: .reply, at: sentAt)
        outbox.set(id, .sent)
        let unrelated = try Fixtures.userRow("something else", id: "u0", at: sentAt.addingTimeInterval(1))
        let old = try Fixtures.userRow("fix the tests", id: "u-old", at: sentAt.addingTimeInterval(-3_600))
        outbox.reconcile(ref, rows: [unrelated, old])
        #expect(outbox.pending(for: ref).count == 1, "neither another text nor an hour-old repeat is this message")
        let arrived = try Fixtures.userRow("fix the tests\n\nAttached: /tmp/a.png", id: "u1", at: sentAt.addingTimeInterval(2))
        outbox.reconcile(ref, rows: [unrelated, arrived])
        #expect(outbox.pending(for: ref).isEmpty)
        #expect(outbox.isDelivered(rowID: "u1") && !outbox.isDelivered(rowID: "u0"))
        #expect(Outbox.gotItLabel == "Claude got it")
    }

    /// #266: Claude Code cut a long typed message into a paste chunk and typed keys inside a word, and a daemon before the
    /// fix showed the row as "we see ac" / blank line / "tually". The words are the message; only the breaks differ.
    @Test func aLongMessageWhoseRowGotLineBreaksInsideIsStillGotIt() throws {
        var outbox = Outbox()
        let sentAt = Date()
        let id = outbox.add(OutgoingMessage(text: "the small chart, actually we see actually what is compared"), to: ref, kind: .reply, at: sentAt)
        outbox.set(id, .sent)
        let split = try Fixtures.userRow("the small chart, actually we see ac\n\ntually what is compared", id: "u3", at: sentAt.addingTimeInterval(40))
        outbox.reconcile(ref, rows: [split])
        #expect(outbox.pending(for: ref).isEmpty && outbox.isDelivered(rowID: "u3"))
        let other = outbox.add(OutgoingMessage(text: "we see actually what"), to: ref, kind: .reply, at: sentAt)
        outbox.set(other, .sent)
        outbox.reconcile(ref, rows: [try Fixtures.userRow("we see act ually what else", id: "u4", at: sentAt.addingTimeInterval(41))])
        #expect(outbox.pending(for: ref).count == 1, "a space inside a word is not a line break the paste wrapper made")
    }

    /// Owner bug 2026-11-22: a message sent while Claude was busy stayed "pending" at the bottom of the chat for hours.
    /// Claude Code joins queued messages into one user turn, so the sent text is in the middle of the row, not at its start.
    @Test func aQueuedMessageJoinedToAnEarlierOneIsStillGotIt() throws {
        var outbox = Outbox()
        let sentAt = Date()
        let id = outbox.add(OutgoingMessage(text: OutgoingMessage.attachmentsOnlyText), to: ref, kind: .reply, at: sentAt)
        outbox.set(id, .sent)
        let joined = try Fixtures.userRow(
            "I'm sending the screenshots now.See attached.\nAttached image: /tmp/a.png", id: "u2", at: sentAt.addingTimeInterval(30)
        )
        outbox.reconcile(ref, rows: [joined])
        #expect(outbox.pending(for: ref).isEmpty, "the pending bubble goes once Claude got the joined message")
        #expect(outbox.isDelivered(rowID: "u2"))
    }

    /// Changed 2026-11-25 (M29): a failed message was refused by the daemon and a queued one never left this device, so a
    /// row with the same words is not it. Only a message that was handed over (the call is running, or it was taken) is.
    @Test func aMessageWhoseCallIsStillRunningButAlreadyShowsInTheTranscriptIsDelivered() throws {
        var outbox = Outbox()
        let id = outbox.add(OutgoingMessage(text: "ping"), to: ref, kind: .reply, at: Date())
        outbox.set(id, .sending)
        outbox.reconcile(ref, rows: [try Fixtures.userRow("ping", id: "u9", at: Date())])
        #expect(outbox.pending(for: ref).isEmpty && outbox.isDelivered(rowID: "u9"))
    }

    @Test func theCoordinatorsFirstMessageMovesToTheSessionItStarted() {
        var outbox = Outbox()
        let pending = SessionRef.pendingCoordinator(on: ref.machineID)
        let id = outbox.add(OutgoingMessage(text: "what needs me?"), to: pending, kind: .coordinator, at: Date())
        outbox.move(id, to: ref)
        #expect(outbox.pending(for: pending).isEmpty)
        #expect(outbox.pending(for: ref).first?.kind == .reply)
    }

    @Test func theStepLogShowsRunningDoneAndFailedSteps() {
        var log = StepLog()
        #expect(!log.isVisible(feedHasRows: false))
        let start = log.begin("Starting Claude on Linux...")
        #expect(log.isRunning && log.steps[0].symbolName == nil)
        log.finish(start, as: "Chat started (abc123)")
        let wait = log.begin("Waiting for the first answer...")
        #expect(log.steps[0].symbolName == "checkmark.circle.fill" && log.isVisible(feedHasRows: false))
        log.finishRunning()
        #expect(!log.isRunning && !log.isVisible(feedHasRows: true), "done and rows shown: the log leaves")
        _ = wait
        let broken = log.begin("Loading")
        log.fail(broken, reason: "timed out")
        #expect(log.hasFailure && log.steps.last?.displayText == "Loading: timed out" && log.isVisible(feedHasRows: true))
        #expect(log.steps.last?.symbolName == "xmark.circle.fill")
    }

    @Test func aStartingSessionHasItsOwnKindOfRef() {
        let machine = UUID()
        let starting = SessionRef.starting(on: machine)
        #expect(starting.isStarting && starting.machineID == machine && !starting.isPendingCoordinator)
        #expect(starting != SessionRef.starting(on: machine))
        #expect(!ref.isStarting)
    }

    @Test func theFeedIsAtItsEndWhenTheLastRowIsInSight() {
        #expect(FeedPinning.isAtEnd(visibleBottom: 6000, contentHeight: 6000, containerHeight: 700))
        #expect(FeedPinning.isAtEnd(visibleBottom: 5980, contentHeight: 6000, containerHeight: 700), "a few points above the end still count")
        #expect(!FeedPinning.isAtEnd(visibleBottom: 5900, contentHeight: 6000, containerHeight: 700), "reading higher up is not the end")
        #expect(FeedPinning.isAtEnd(visibleBottom: 300, contentHeight: 300, containerHeight: 700), "a feed that fits is always at its end")
        #expect(FeedPinning.isAtEnd(visibleBottom: 6300, contentHeight: 6000, containerHeight: 700), "past the end is the end too")
    }

    /// A tall card was answered and left: the content is shorter than where the screen stands, nothing is drawn there.
    @Test func aScreenLeftBelowTheEndIsPastIt() {
        let leftBehind = FeedPinning.Viewport(offset: 900, visibleBottom: 1600, contentHeight: 300, containerHeight: 700)
        #expect(leftBehind.isPastEnd && leftBehind.isAtEnd, "at the end by the old rule, so nothing brought it back")
        #expect(FeedPinning.Viewport(offset: 1300, visibleBottom: 2000, contentHeight: 1500, containerHeight: 700).isPastEnd)
        #expect(!FeedPinning.Viewport(offset: 0, visibleBottom: 700, contentHeight: 300, containerHeight: 700).isPastEnd, "a short feed at its start")
        #expect(!FeedPinning.Viewport(offset: 5300, visibleBottom: 6000, contentHeight: 6000, containerHeight: 700).isPastEnd)
    }

    @Test func olderRowsAboveLeaveTheRowsBeingReadWhereTheyWere() {
        // Read at the top of 6000 pt of rows on a 700 pt screen: 5300 pt from the end.
        let before = FeedPinning.Viewport(offset: 0, visibleBottom: 700, contentHeight: 6000, containerHeight: 700)
        #expect(before.distanceFromEnd == 5300)
        // 9000 pt of older rows arrive above and the system left the offset alone.
        let untouched = FeedPinning.Viewport(offset: 0, visibleBottom: 700, contentHeight: 15000, containerHeight: 700)
        #expect(untouched.offset(keepingEndDistance: 5300) == 9000)
        // The system already kept the place: the write changes nothing.
        let kept = FeedPinning.Viewport(offset: 9000, visibleBottom: 9700, contentHeight: 15000, containerHeight: 700)
        #expect(kept.offset(keepingEndDistance: 5300) == 9000)
        // Insets do not matter: the visible edge is 60 pt off the plain sum, the shift is the same.
        let inset = FeedPinning.Viewport(offset: -60, visibleBottom: 700, contentHeight: 15000, containerHeight: 760)
        #expect(inset.offset(keepingEndDistance: 5300) == 8940)
        #expect(untouched.offset(keepingEndDistance: 20000) == 0, "never above the start")
    }

    @Test func onlyAChangeOfSizeIsALayoutChange() {
        let start = FeedPinning.Viewport(offset: 100, visibleBottom: 800, contentHeight: 6000, containerHeight: 700)
        let scrolled = FeedPinning.Viewport(offset: 300, visibleBottom: 1000, contentHeight: 6000, containerHeight: 700)
        let grown = FeedPinning.Viewport(offset: 100, visibleBottom: 800, contentHeight: 6100, containerHeight: 700)
        let keyboard = FeedPinning.Viewport(offset: 100, visibleBottom: 500, contentHeight: 6000, containerHeight: 400)
        #expect(!scrolled.sizeChanged(from: start), "a scroll alone moves nothing")
        #expect(grown.sizeChanged(from: start) && keyboard.sizeChanged(from: start))
        #expect(!start.isAtEnd && FeedPinning.Viewport(offset: 5300, visibleBottom: 6000, contentHeight: 6000, containerHeight: 700).isAtEnd)
    }

    @Test func theNewestRowsOfAFeedAreNeverLazy() {
        #expect(FeedPinning.eagerStart(count: 0) == 0)
        #expect(FeedPinning.eagerStart(count: 50) == 0, "a first page is laid out whole")
        #expect(FeedPinning.eagerStart(count: 199) == 0)
        #expect(FeedPinning.eagerStart(count: 200) == 50, "the border moves in steps")
        #expect(FeedPinning.eagerStart(count: 249) == 50)
        #expect(FeedPinning.eagerStart(count: 1000) == 850)
        for count in [0, 1, 149, 150, 151, 500, 5000] {
            #expect(count - FeedPinning.eagerStart(count: count) >= min(count, FeedPinning.eagerRows), "\(count)")
        }
    }

    @Test func theHubBannerNeverLeavesTheScreenWithoutWords() {
        #expect(HubStatus.connecting.bannerText(hubName: "Linux", address: "100.64.0.10") == "Connecting to the hub (Linux)...")
        #expect(HubStatus.connecting.showsSpinner)
        let down = HubStatus.unreachable(reason: "The request timed out.")
        #expect(down.bannerText(hubName: "Linux", address: "100.64.0.10") == "Could not reach the hub (Linux, 100.64.0.10): The request timed out.. Retrying...")
        #expect(!down.showsSpinner && down.isUnreachable)
        #expect(HubStatus.reachable.bannerText(hubName: "Linux", address: "x") == nil)
    }

    @Test func theNewSessionSheetPicksAMachineAgainWhenOneComesOnline() {
        let a = UUID(), b = UUID()
        #expect(NewSessionPresentation.defaultMachine(current: nil, online: []) == nil)
        #expect(NewSessionPresentation.defaultMachine(current: nil, online: [a, b]) == a)
        #expect(NewSessionPresentation.defaultMachine(current: b, online: [a, b]) == b)
        #expect(NewSessionPresentation.defaultMachine(current: b, online: [a]) == a)
        #expect(NewSessionPresentation.noMachineNotice(onlineCount: 0, hubStatus: .connecting) == "No machine online yet. Connecting to the hub...")
        #expect(NewSessionPresentation.noMachineNotice(onlineCount: 0, hubStatus: .unreachable(reason: "x"))?.contains("does not answer") == true)
        #expect(NewSessionPresentation.noMachineNotice(onlineCount: 1, hubStatus: .reachable) == nil)
    }

    @Test func theCoordinatorAlwaysHasAMachineToOpenOn() throws {
        #expect(CoordinatorPresentation.defaultMachine(in: []) == nil)
        var other = MachineState(endpoint: Fixtures.endpoint("Mac mini Pro"))
        var hub = MachineState(endpoint: Fixtures.endpoint("Linux", host: "100.64.0.11"))
        #expect(CoordinatorPresentation.defaultMachine(in: [other, hub])?.endpoint.name == "Mac mini Pro", "offline machines still open the screen")
        hub.apply(hub: HubMachine(name: "Linux", online: true, hub: true))
        other.apply(hub: HubMachine(name: "Mac mini Pro", online: true))
        #expect(CoordinatorPresentation.defaultMachine(in: [other, hub])?.endpoint.name == "Linux", "in hub mode the hub runs the coordinator")
    }

    @Test func actionFeedbackNamesMachineAndAction() {
        #expect(ActionFeedback.running("send the message", machine: "Linux").text == "Send the message on Linux...")
        #expect(ActionFeedback.succeeded("stop the chat", machine: "Linux").text == "Stop the chat on Linux: done")
        let failed = ActionFeedback.failed("kill the chat", machine: "Linux", reason: "no such pid")
        #expect(failed.text == "Could not kill the chat on Linux: no such pid" && failed.state == .failed)
    }
}

import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

private enum RowActionTestError: Error { case noHello }

/// The rules the app's busy buttons, optimistic lists and row actions share (#385): one place each, tested here.
struct RowActionRulesTests {
    // MARK: NavigationGuard (#550)

    @Test func aRowActionOpensItsResultOnlyWhileNothingWasOpenedSince() {
        var navigation = NavigationGuard()
        let untouched = navigation.takeSnapshot()
        #expect(navigation.isCurrent(untouched), "nothing happened meanwhile: the result opens")
        navigation.didNavigate()
        #expect(!navigation.isCurrent(untouched), "the owner opened another chat: the slow result stays in the list")
    }

    @Test func theLaterOfTwoRowActionsAloneMayShowWhatItOpened() {
        var navigation = NavigationGuard()
        let first = navigation.takeSnapshot()
        let second = navigation.takeSnapshot()
        #expect(navigation.isCurrent(second) && !navigation.isCurrent(first))
    }

    // MARK: BusyRun

    @Test func aBusyRunStartsOnceUntilItEnds() {
        var busy = BusyRun()
        let first = busy.begin()
        #expect(first && busy.isRunning && busy.taps == 1)
        let second = busy.begin()
        #expect(!second && busy.taps == 1, "a second tap while it runs starts nothing")
        busy.end()
        #expect(!busy.isRunning)
        let third = busy.begin()
        #expect(third && busy.taps == 2)
    }

    @Test func aRemovedRowStaysAwayWhenDoneAndComesBackWithALineWhenRefused() {
        var removal = OptimisticRemoval<String>()
        let left = removal.begin("a")
        let again = removal.begin("a")
        #expect(left && !again, "a second tap on a row that already left does nothing")
        #expect(removal.isRemoved("a") && removal.taps == 1)
        removal.finish("a", done: true, refusal: "unused")
        #expect(removal.isRemoved("a") && removal.failure == nil)
        let other = removal.begin("b")
        removal.finish("b", done: false, refusal: "Studio did not unmute \"b\", so nothing changed.")
        #expect(other && !removal.isRemoved("b"))
        #expect(removal.failure?.id == "b")
        #expect(removal.failure?.text == "Studio did not unmute \"b\", so nothing changed.")
        let retried = removal.begin("b")
        #expect(retried && removal.failure == nil, "the next tap clears the line")
        removal.keep(only: ["b"])
        #expect(!removal.isRemoved("a") && removal.isRemoved("b"))
        removal.forget("b")
        #expect(removal.removed.isEmpty)
        _ = removal.begin("c")
        removal.finish("c", done: false, refusal: nil)
        #expect(!removal.isRemoved("c") && removal.failure == nil, "the model says it: no second line")
    }

    @Test func onePendingActionPerMachineAndOtherMachinesStayFree() {
        var pending = PendingPerMachine()
        let studio = UUID()
        let laptop = UUID()
        #expect(!pending.isBusy(studio), "a machine nobody touched is free")
        let first = pending.begin(studio)
        #expect(first && pending.isBusy(studio), "the section is busy from the tap on, before the unlock is asked")
        let second = pending.begin(studio)
        #expect(!second, "a second row or Revoke all on that machine starts nothing")
        let other = pending.begin(laptop)
        #expect(other, "another machine stays usable")
        pending.end(studio)
        #expect(!pending.isBusy(studio) && pending.isBusy(laptop), "its controls are back, the other machine waits on")
        let retried = pending.begin(studio)
        #expect(retried, "a cancelled or refused revoke may be tried again")
        pending.end(laptop)
        pending.end(laptop)
        #expect(!pending.isBusy(laptop), "ending twice is harmless")
    }

    @Test func theBusyWordsNameTheMachine() {
        #expect(RevokeWords.busy(on: "Studio") == "Revoking on Studio...")
    }

    @Test func oneSentenceForARefusedRowAction() {
        #expect(RowRefusal.sentence(machine: "Studio", didNot: "bring back \"Fix login\"") == "Studio did not bring back \"Fix login\", so nothing changed.")
        #expect(RowRefusal.sentence(machine: "Laptop", didNot: "sign out every device") == "Laptop did not sign out every device, so nothing changed.")
    }

    @Test func oneSentenceForAChatActionStartedAndFailedOnTheList() {
        #expect(ChatActionWords.started("Resume", title: "Fix login") == "Resume: \"Fix login\"...")
        #expect(ChatActionWords.failed("Resume", title: "Fix login") == "Resume failed for \"Fix login\". Open the chat to see why.")
    }

    @Test func mutedChatsAreReadFromEveryMachine() throws {
        guard case .hello(let machine, _) = try Fixtures.event("helloWithSessions") else { throw RowActionTestError.noHello }
        let studio = Fixtures.endpoint("Studio", host: "100.64.0.1")
        var state = AppState(endpoints: [studio])
        let muted = try Fixtures.session("working", overriding: ["id": "m1", "muted": true])
        let loud = try Fixtures.session("working", overriding: ["id": "l1", "muted": false])
        try state.apply(.hello(machine: machine, sessions: [muted, loud]), from: studio.id)
        #expect(state.mutedChats.map(\.ref) == [SessionRef(machineID: studio.id, sessionID: "m1")])
        #expect(state.mutedChats.first?.title == muted.title)
        #expect(state.mutedChats.first?.machine == (try state.machine(id: studio.id)).shownName)
    }

    @Test func aPendingFileTakesItsKindFromItsMediaType() {
        #expect(AttachedFile.Kind(mediaType: "image/png") == .image)
        #expect(AttachedFile.Kind(mediaType: "audio/m4a") == .audio)
        #expect(AttachedFile.Kind(mediaType: "application/pdf") == .file)
        #expect(AttachedFile.Kind(mediaType: "audio/m4a").chipSymbol == "waveform")
        #expect(AttachedFile.Kind(mediaType: "text/plain").chipSymbol == "doc")
    }

    @Test func theWordsAViewSharesWithTheModel() {
        #expect(PairOtherDevicePhase.window == "2 minutes")
        #expect(PairOtherDevicePhase.after(PairWindowStatus(state: .expired), link: "l", expiresAt: Date()) == .ended("The 2 minutes are over. Open it again."))
        #expect(PairOtherDevicePhase.scanHint == "On the new device, open Fardesk and scan this code. It works once, for 2 minutes.")
        #expect(CardWords.looksDestructiveOpenApp == "This looks destructive. Open Fardesk to confirm.")
    }

    @Test func aPushDecodesOnceForASilentPushAndATappedOne() {
        let vault = RelayKeyVault(service: "fardesk.test.push.\(UUID().uuidString)")
        let payload: [AnyHashable: Any] = ["machine": "m1", "sessionId": "s1", "requestId": "r1", "badge": 3]
        let tapped = PushAction.decode(actionIdentifier: PushAction.allowIdentifier, userInfo: payload, text: nil, vault: vault)
        #expect(tapped?.action == .decide(.allow, PushTarget(machine: "m1", sessionID: "s1", requestID: "r1")))
        #expect(tapped?.info == ["machine": "m1", "sessionId": "s1", "requestId": "r1"], "only the text values")
        let wipe: [AnyHashable: Any] = ["command": "wipe"]
        #expect(PushAction.decode(actionIdentifier: "", userInfo: wipe, text: nil, vault: vault)?.action == .wipe, "no relay link: the outer wipe counts")
        #expect(PushAction.decode(actionIdentifier: "", userInfo: payload, text: nil, vault: vault) == nil)
    }
}

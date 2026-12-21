import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

private let now = Date(timeIntervalSince1970: 1_800_000_000)

private enum OptimisticTestError: Error { case noHello, noStoppedDemoChat }

/// A row action shows at once (owner, 2026-11-24): the row leaves, moves or says "Ending..." the moment it is
/// tapped; the machine is told after; a refusal puts the row back and the list says why.
struct OptimisticRowsTests {
    private func machine() throws -> Machine {
        guard case .hello(let machine, _) = try Fixtures.event("helloWithSessions") else { throw OptimisticTestError.noHello }
        return machine
    }

    private func session(_ fixture: String, id: String) throws -> SessionSummary {
        try Fixtures.session(fixture, overriding: ["id": id])
    }

    private func state(_ sessions: [SessionSummary]) throws -> MachineState {
        var state = MachineState(endpoint: Fixtures.endpoint("Studio"))
        state.apply(.hello(machine: try machine(), sessions: sessions))
        return state
    }

    private func threeChats() throws -> [SessionSummary] {
        [try session("working", id: "live"), try session("endedTakeover", id: "stopped-a"), try session("endedTakeover", id: "stopped-b")]
    }

    @Test func aRemovedChatLeavesTheListAtOnceAndStaysAwayWhileTheMachineStillListsIt() throws {
        var state = try state(try threeChats())
        #expect(state.listedSessions.map(\.id).contains("stopped-a"))
        state.removeFromListNow("stopped-a")
        #expect(!state.listedSessions.map(\.id).contains("stopped-a"), "gone with the tap, before any answer")
        #expect(state.sessions.count == 3, "nothing is deleted: the chat is only not listed")
        state.apply(.hello(machine: try machine(), sessions: try threeChats()))
        #expect(!state.listedSessions.map(\.id).contains("stopped-a"), "an older list from the machine does not bring it back")
    }

    @Test func aRefusedRemovalPutsTheChatBackWhereItWas() throws {
        var state = try state(try threeChats())
        let before = state.listedSessions.map(\.id)
        state.removeFromListNow("stopped-a")
        state.putBackInList("stopped-a")
        #expect(state.listedSessions.map(\.id) == before)
    }

    @Test func theMachinesOwnListSettlesTheRemoval() throws {
        var state = try state(try threeChats())
        state.removeFromListNow("stopped-a")
        state.apply(.hello(machine: try machine(), sessions: try threeChats().filter { $0.id != "stopped-a" }))
        #expect(state.optimistic.removed.isEmpty, "the machine no longer lists it: nothing left to remember")
        state.apply(.hello(machine: try machine(), sessions: try threeChats()))
        #expect(state.listedSessions.map(\.id).contains("stopped-a"), "brought back later (Older chats): it shows again")
    }

    @Test func aRemovedChatThatRunsAgainShowsAgain() throws {
        var state = try state(try threeChats())
        state.removeFromListNow("stopped-a")
        state.apply(.session(try session("working", id: "stopped-a")))
        #expect(state.listedSessions.map(\.id).contains("stopped-a"))
    }

    @Test func aPinShowsAtOnceAndARefusalUndoesIt() throws {
        var state = try state(try threeChats())
        let before = state.listedSessions.map(\.id)
        let pinnedBefore = state.labelNow(.pin(true), id: "stopped-b")
        let previous = try #require(pinnedBefore)
        #expect(!previous.pinned)
        #expect(state.listedSessions.first?.id == "stopped-b" && state.listedSessions.first?.label.pinned == true)
        state.putBackLabel(previous, undoing: .pin(true), id: "stopped-b")
        state.releaseHeldOrder()
        #expect(state.listedSessions.map(\.id) == before)
        #expect(state.labelNow(.pin(true), id: "no such chat") == nil)
    }

    @Test func aNewNameOrColourShowsAtOnceAndARefusalUndoesIt() throws {
        var state = try state(try threeChats())
        let before = try #require(state.sessions.first { $0.id == "live" }).label
        let renamed = state.showLabelNow(.rename("Tax return"), id: "live")
        let undoRename = try #require(renamed)
        let colour = try #require(LabelPalette.quick.first { $0.color != before.color }?.color)
        let coloured = state.showLabelNow(.color(colour), id: "live")
        let undoColour = try #require(coloured)
        let shown = try #require(state.sessions.first { $0.id == "live" })
        #expect(shown.displayTitle == "Tax return" && shown.label.color == colour && shown.label.pinned == before.pinned)
        // #341: the refused rename takes back the name only; the colour chosen after it stays.
        undoRename(&state)
        #expect(state.sessions.first { $0.id == "live" }?.label.name == before.name)
        #expect(state.sessions.first { $0.id == "live" }?.label.color == colour)
        undoColour(&state)
        #expect(state.sessions.first { $0.id == "live" }?.label == before)
    }

    @Test func aRefusalLeavesAValueChangedSinceInPlace() throws {
        var state = try state(try threeChats())
        let renamed = state.showLabelNow(.rename("Tax return"), id: "live")
        let undoRename = try #require(renamed)
        state.labelNow(.rename("Holiday plan"), id: "live")
        undoRename(&state)
        #expect(state.sessions.first { $0.id == "live" }?.displayTitle == "Holiday plan", "the newer name is not taken back")
    }

    @Test func anEndedChatSaysEndingAtOnceUntilTheMachineSaysStopped() throws {
        var state = try state(try threeChats())
        state.showEndingNow("live")
        #expect(state.optimistic.ending == ["live"])
        let live = try #require(state.sessions.first { $0.id == "live" })
        let row = SessionRowModel(session: live, now: now, pending: .ending)
        #expect(row.badge == .stopped && row.preview == "Ending..." && row.time == nil)
        #expect(SessionRowModel(session: live, now: now).badge == .working, "without the tap the row is as the machine says")
        state.apply(.session(try session("endedTakeover", id: "live")))
        #expect(state.optimistic.ending.isEmpty, "stopped for real: the row shows the machine's own state")
    }

    @Test func aRefusedEndShowsTheChatAsItIs() throws {
        var state = try state(try threeChats())
        state.showEndingNow("live")
        state.endingFailed("live")
        #expect(state.optimistic.ending.isEmpty)
    }
}

/// The same through the real model, on the demo machines: they refuse every change, which is the refusal case.
@MainActor
struct OptimisticRefusalTests {
    /// The started demo with its first listed chat that is stopped (or, for `stopped` false, still runs).
    private func demo(stopped: SessionStatus? = .ended, _ body: (AppModel, SessionRef) async throws -> Void) async throws {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        defer { model.endDemo() }
        await model.start()
        for machine in model.state.machines {
            if let chat = machine.listedSessions.first(where: { ($0.status == .ended) == (stopped == .ended) }) {
                return try await body(model, SessionRef(machineID: machine.id, sessionID: chat.id))
            }
        }
        throw OptimisticTestError.noStoppedDemoChat
    }

    private func listed(_ model: AppModel, _ ref: SessionRef) -> Bool {
        (try? model.state.machine(id: ref.machineID))?.listedSessions.contains { $0.id == ref.sessionID } == true
    }

    @Test func aRefusedRemovalBringsTheRowBackAndTheListSaysWhy() async throws {
        try await demo { model, ref in
            let done = await model.hide(ref)
            #expect(!done)
            #expect(listed(model, ref), "the row is back")
            let notice = try #require(model.notices[.list])
            #expect(notice.state == .failed && notice.text.contains("remove the chat from the list"))
            #expect(model.lastError == nil, "the list says it; no alert on top")
        }
    }

    @Test func anAcceptedPinStaysAndSaysNothing() async throws {
        try await demo { model, ref in
            let done = await model.label(.pin(true), ref, notice: .failureInList)
            #expect(done)
            let pinned = try model.state.machine(id: ref.machineID).sessions.first { $0.id == ref.sessionID }?.label.pinned
            #expect(pinned == true)
            #expect(model.notices[.list] == nil && model.lastError == nil)
        }
    }

    @Test func anAcceptedEndShowsStoppedAndForgetsTheMark() async throws {
        try await demo(stopped: nil) { model, ref in
            #expect(await model.endFromList(ref))
            try await eventually("the chat stopped", timeout: .seconds(5)) {
                try model.state.machine(id: ref.machineID).sessions.first(where: { $0.id == ref.sessionID })?.status == .ended
            }
            #expect(try model.state.machine(id: ref.machineID).optimistic.ending.isEmpty)
        }
    }
}

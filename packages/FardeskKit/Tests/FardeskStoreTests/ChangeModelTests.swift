import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Change model (round 10, row 3.2) and the mute that shows at once (row 4.7b).
@MainActor
struct ChangeModelTests {
    private let aliases = ["default", "fable", "opus", "sonnet", "haiku"]

    @Test func theMenuListsTheMachinesModelsWithoutDefault() {
        #expect(ModelChoice.choices(from: aliases) == ["fable", "opus", "sonnet", "haiku"])
    }

    @Test func aFullIdMarksTheAliasItContains() {
        let choices = ModelChoice.choices(from: aliases)
        #expect(ModelChoice.current(rowModel: "claude-sonnet-5-5", among: choices) == "sonnet")
        #expect(ModelChoice.current(rowModel: "claude-opus-5-5", among: choices) == "opus")
        #expect(ModelChoice.current(rowModel: "Claude-Haiku-5-5", among: choices) == "haiku")
        #expect(ModelChoice.current(rowModel: nil, among: choices) == "default")
        #expect(ModelChoice.current(rowModel: "something-else", among: choices) == nil)
    }

    @Test func theLongestAliasWinsWhenSeveralMatch() {
        #expect(ModelChoice.current(rowModel: "claude-opus-1m-5-5", among: ["opus", "opus-1m"]) == "opus-1m")
    }

    @Test func theNextAnswerLineNamesTheChoice() {
        #expect(ModelChoice.shownName("sonnet") == "sonnet")
        #expect(ModelChoice.shownName(nil) == "the default model")
        #expect(ModelChoice.shownName("default") == "the default model")
    }

    @Test func aDemoChatShowsTheChosenModelAndTheListSaysWhatHappens() async throws {
        try await withDemoChat { model, ref in
            @MainActor func shown() -> String? {
                model.state.machines.first { $0.id == ref.machineID }?.sessions.first { $0.id == ref.sessionID }?.model
            }
            // The demo pushes the changed row through its event stream, so the list follows a moment later.
            @MainActor func shownModel(becoming wanted: String?) async throws -> String? {
                try await eventually("the list shows the model \(wanted ?? "default")", timeout: .seconds(5), every: .milliseconds(50)) {
                    shown() == wanted
                }
                return shown()
            }
            let chat = try #require(model.state.machines.first { $0.id == ref.machineID }?.sessions.first { $0.id == ref.sessionID })
            #expect(model.offersChangeModel(chat, on: ref.machineID) == (chat.can(.message) && chat.status != .ended), "the demo offers it for a running chat that takes messages")
            #expect(await model.setModel("sonnet", ref))
            let afterSwitch = try await shownModel(becoming: "sonnet")
            #expect(afterSwitch == "sonnet")
            #expect(model.notices[.list]?.text == "Model changed. The next answer uses sonnet.")

            #expect(await model.setModel(nil, ref))
            let afterDefault = try await shownModel(becoming: nil)
            #expect(afterDefault == nil)
        }
    }

    @Test func aMuteShowsInTheRowAtOnceAndUndoesToTheOldState() throws {
        var machine = MachineState(endpoint: Fixtures.endpoint("Studio"))
        let chat = try Fixtures.session("working", overriding: ["id": "live", "muted": false])
        machine.apply(.session(chat))
        let shown = machine.showNow(\.muted, true, id: "live")
        let undo = try #require(shown, "answers how to undo it")
        #expect(machine.sessions.first { $0.id == "live" }?.muted == true, "shown before any answer")
        undo(&machine)
        #expect(machine.sessions.first { $0.id == "live" }?.muted == false)
        #expect(machine.showNow(\.muted, true, id: "nope") == nil)
    }

    @Test func aMuteTheMachineAcceptsStaysAndOneItRefusesIsPutBack() async throws {
        try await withReadyChat(SeedSession.editsSessionID) { model, ref, daemon in
            @MainActor func muted() -> Bool? { model.state.machines.first { $0.id == ref.machineID }?.sessions.first { $0.id == ref.sessionID }?.muted }
            #expect(muted() == false)
            #expect(await model.mute(true, ref))
            #expect(muted() == true)
            model.stop()
            await daemon.stopServer()
            #expect(await !model.mute(false, ref))
            #expect(muted() == true, "the refused unmute is put back")
            #expect(model.notices[.session(ref)]?.state == .failed)
        }
    }

    /// The route exists only from this release on: the cross-version gate runs these against the previous daemon.
    @Test(.enabled(if: DaemonCapabilities.isCurrentBuild, DaemonCapabilities.newerThanPreviousReleaseReason))
    func aChatThatCannotChangeItsModelRefusesWithTheMachinesMessage() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                #expect(model.machineSupports(.changeModel, on: endpoint.id))
                #expect(model.changeModelChoices(on: endpoint.id).contains("sonnet"))
                for id in [SeedSession.hookSessionID, SeedSession.endedSessionID] {
                    let ref = SessionRef(machineID: endpoint.id, sessionID: id)
                    let session = try #require(model.state.machines.first { $0.id == endpoint.id }?.sessions.first { $0.id == id })
                    #expect(session.can(.model) == (session.status != .ended), "offered for a running chat, gone once it ended")
                    #expect(model.offersChangeModel(session, on: endpoint.id) == session.can(.model), "on a real machine the chat's own list decides")
                    #expect(await !model.setModel("sonnet", ref))
                    let notice = try #require(model.notices[.session(ref)])
                    #expect(notice.state == .failed)
                    #expect(!notice.text.isEmpty)
                    if id == SeedSession.hookSessionID {
                        #expect(notice.text.contains("This chat runs in a terminal: take it over first, then change the model."), "\(notice.text)")
                    }
                }
                model.stop()
            }
        }
    }
}

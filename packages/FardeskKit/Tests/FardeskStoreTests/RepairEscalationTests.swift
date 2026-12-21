import FardeskDemo
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// The AI route of the repair engine on the demo's computers: a check that stays blocked with no direct step starts a
/// helper on the affected computer in the same tap (#562), and a helper that waits for the owner brings its decision to
/// the screen where Fix it was tapped (#564).
@MainActor
struct RepairEscalationTests {
    private func demo() async throws -> AppModel {
        let model = AppModel.makeTestDemo(world: try DemoWorld(replyDelay: .milliseconds(20)))
        await model.start()
        model.demoActionsAllowed = true
        return model
    }

    @Test func aFailureNoStepCanRepairStartsAHelperOnItsComputerInTheSameTap() async throws {
        let model = try await demo()
        defer { model.endDemo() }
        let machine = try #require(model.state.machines.first { $0.isOnline })
        let before = Set(machine.sessions.map(\.id))
        let failure = FailureContext(
            failureId: nil, machineID: machine.id, machineName: machine.shownName, action: "start the chat", reason: "x",
            surface: .alert, chatID: nil)
        let target = model.repairTarget(for: failure)
        #expect(target == .failure(failure.id, machine: machine.id))
        model.fix(failure)
        let run = try await RepairWait.until(model, target, timeout: .seconds(15)) { $0.lastHelper != nil || !$0.phase.isActive }
        let helper = try #require(run.lastHelper, "no helper started: \(run.phase)")
        #expect(helper.machineID == machine.id, "the helper runs on the computer that failed")
        #expect(!before.contains(helper.sessionID), "a new chat, not one of the owner's")
        #expect(run.steps.contains("started a helper chat"), "\(run.steps)")
    }

    @Test func aHelperThatWaitsForTheOwnerBringsItsDecisionWhereFixItWasTapped() async throws {
        let model = try await demo()
        defer { model.endDemo() }
        let machine = try #require(model.state.machines.first { $0.sessions.contains { $0.status == .waiting } })
        let waiting = try #require(machine.sessions.first { $0.status == .waiting })
        let helper = SessionRef(machineID: machine.id, sessionID: waiting.id)
        let target = RepairTarget.machine(machine.id)
        let begun = model.repairs.begin(target, initiator: InitiatingDevice(platform: .phone, presence: .away))
        let run = try #require(begun)
        model.repairs.set(.helping(helper: helper), for: run.id, target)
        model.repairs.setWatch(FixItWatch(helper: helper), for: run.id, target)
        model.reportFinishedFixes(on: machine.id)
        #expect(model.repairRun(for: target)?.phase == .needsDecision(helper: helper), "the decision comes to this device")
        let shown = RepairPresentation(try #require(model.repairRun(for: target)))
        #expect(shown.decisionIn == helper && !shown.isBusy, "no spinner: the owner's answer is what it waits for")
        #expect(shown.controls.contains(.cancel), "the owner can still cancel instead of deciding")
        try await eventually("the helper's chat is loaded so its card answers here", timeout: .seconds(10)) {
            !model.feeds.feed(for: helper).activities.isEmpty
        }
    }
}

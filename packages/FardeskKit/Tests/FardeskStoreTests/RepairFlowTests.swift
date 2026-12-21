import FardeskDemo
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// The repair engine end to end on the demo's computers and on computers that do not answer: scoped resend (#563),
/// stays where it was tapped (#566), cancel (#567), waits for a connection (#568), checks before Fixed (#565).
@MainActor
struct RepairFlowTests {
    private static func ended(_ run: RepairRun) -> Bool { !run.phase.isActive }

    @Test func fixItOnOneNotSentMessageSendsOnlyThatMessageAndStaysInPlace() async throws {
        var trouble = DemoTrouble()
        trouble.refuseFirstSend = true
        let (model, ref) = try await idleDemoChat(trouble)
        defer { model.endDemo() }
        _ = await model.submit(OutgoingMessage(text: "first"), to: ref)
        _ = await model.submit(OutgoingMessage(text: "second"), to: ref)
        try await eventually("both say Not sent", timeout: .seconds(10)) { model.outbox.pending(for: ref).filter(\.canRetry).count == 2 }
        let first = try #require(model.outbox.pending(for: ref).first { $0.text == "first" })
        let failure = try #require(first.failure)
        #expect(model.repairTarget(for: failure) == .message(ref, first.id), "the failure's Fix it is about this one message")
        model.fix(failure)
        let run = try await RepairWait.until(model, .message(ref, first.id), Self.ended)
        #expect(run.phase.isFixed, "\(run.phase)")
        #expect(model.outbox.pending(for: ref).contains { $0.text == "second" && $0.canRetry }, "the other message is not touched")
        #expect(model.chatToOpen == nil, "Fix it opens no other screen")
    }

    @Test func aChatThatAlreadyGoesOnIsCheckedAndNothingIsDone() async throws {
        let (model, ref) = try await idleDemoChat()
        defer { model.endDemo() }
        model.fixIt(ref)
        let run = try await RepairWait.until(model, .chat(ref), Self.ended)
        #expect(run.phase == .fixed("Checked: It is ready for your next message. Nothing needed repair."))
        #expect(run.steps.isEmpty && run.lastHelper == nil, "no helper for a chat that is fine")
    }

    @Test func aCancelledRepairStaysCancelled() async throws {
        let (model, ref) = try await idleDemoChat()
        defer { model.endDemo() }
        model.fixIt(ref)
        model.cancelRepair(.chat(ref))
        try await Task.sleep(for: .milliseconds(300))
        guard case .cancelled? = model.repairRun(for: .chat(ref))?.phase else {
            Issue.record("a late answer replaced the cancel: \(String(describing: model.repairRun(for: .chat(ref))?.phase))")
            return
        }
    }

    @Test func aMissingChatRepairFindsTheExactChatThroughTheWholeList() async throws {
        let (model, ref) = try await idleDemoChat()
        defer { model.endDemo() }
        // The verify of a missing chat reads the computer's whole list (allSessions), not the short main
        // listing, and only the exact session id counts. It must find this chat and say so.
        model.repair(.missingChat(ref))
        let run = try await RepairWait.until(model, .missingChat(ref), Self.ended)
        #expect(run.phase == .fixed("Checked: The chat is there again. Nothing needed repair."), "\(run.phase)")
    }

    @Test func aComputerThatDoesNotAnswerWaitsForAConnectionAndCanBeCancelled() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, endpoints) = try await sandbox.startedModelWithDeadMachines(["Box"])
            defer { model.stop() }
            let target = RepairTarget.machine(endpoints[0].id)
            model.repair(target)
            let run = try await RepairWait.until(model, target, timeout: .seconds(30)) {
                if case .waitingForConnection = $0.phase { true } else { !$0.phase.isActive }
            }
            guard case .waitingForConnection(let until) = run.phase else { Issue.record("\(run.phase)"); return }
            #expect(until == run.startedAt.addingTimeInterval(AppModel.repairWaitLimit))
            #expect(RepairPresentation(run).controls == [.cancel] && RepairPresentation(run).isBusy)
            model.cancelRepair(target)
            #expect(model.repairRun(for: target)?.phase == .cancelled("Cancelled. Nothing was changed."))
        }
    }

    @Test func fixItOnAFailedUpdateRunsItAgainForThatMachineOnlyAndChecksTheVersion() async throws {
        try await StoreSandbox.with { sandbox in
            let newest = try UpdateServer(version: "4.3.0", package: Data([1, 2, 3]))
            let old = try UpdateServer(version: "4.2.0", outcome: .refusesOnceThenBecomesNewer("4.3.0"))
            let peer = try UpdateServer(version: "4.2.0", outcome: .becomesNewer("4.3.0"))
            for server in [newest, old, peer] { try await server.start() }
            defer { for server in [newest, old, peer] { server.stop() } }
            let rig = try await makeUpdateRig(sandbox, [
                UpdateRigMachine(name: "Newest", url: newest.url, version: "4.3.0"),
                UpdateRigMachine(name: "Old", url: old.url, version: "4.2.0"),
                UpdateRigMachine(name: "Peer", url: peer.url, version: "4.2.0"),
            ])
            await rig.model.updateAll()
            let id = try #require(rig.ids["Old"])
            guard case .failed? = rig.model.machineUpdates[id] else { Issue.record("the refusing machine shows as failed"); return }
            let target = RepairTarget.update(id)
            rig.model.repair(target)

            let run = try await RepairWait.until(rig.model, target, timeout: .seconds(30), Self.ended)
            #expect(run.phase == .fixed("Ran the update again for only this machine. It runs 4.3.0."), "\(run.phase)")
            #expect(old.posted.count == 2, "the failed machine got the update a second time")
            #expect(peer.posted.count == 1 && newest.posted.isEmpty, "a healthy machine is never touched by Fix it")
        }
    }
}

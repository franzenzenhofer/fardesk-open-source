import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Waits for a repair to reach a state (the engine runs in its own task).
@MainActor
enum RepairWait {
    static func until(
        _ model: AppModel, _ target: RepairTarget, timeout: Duration = .seconds(15), _ condition: @escaping (RepairRun) -> Bool
    ) async throws -> RepairRun {
        try await eventually("repair of \(target)", timeout: timeout, every: .milliseconds(20)) {
            model.repairRun(for: target).map(condition) ?? false
        }
        return try #require(model.repairRun(for: target))
    }
}

/// #551 and its core tickets: one repair per target (#567), the initiating device (#560), one instruction (#561), the
/// fresh checks (#565).
struct RepairTests {
    private static let ref = SessionRef(machineID: UUID(), sessionID: "s1")

    // MARK: #560 the device that asked

    @Test func onlyAMacThatIsTheComputerIsAtIt() {
        let own: Set<String> = ["100.64.0.7"]
        for platform in [DevicePlatform.phone, .tablet, .unknown] {
            #expect(InitiatingDevice.at(platform, targetHost: "100.64.0.7", ownAddresses: own).presence == .away, "\(platform)")
        }
        #expect(InitiatingDevice.at(.mac, targetHost: "100.64.0.7", ownAddresses: own).presence == .atTarget)
        #expect(InitiatingDevice.at(.mac, targetHost: "localhost", ownAddresses: []).presence == .atTarget)
        #expect(InitiatingDevice.at(.mac, targetHost: "100.64.0.9", ownAddresses: own).presence == .away, "a Mac controlling another computer")
        #expect(InitiatingDevice.at(.mac, targetHost: nil, ownAddresses: own).presence == .away, "unknown: remote help")
        #expect(InitiatingDevice(platform: .phone, presence: .atTarget).presence == .away, "a phone is never at the computer")
    }

    @Test func theAwayRuleNamesTheDeviceAndOnlyTheComputerItselfIsNotAway() {
        let phone = FixItPlan.awayRule(InitiatingDevice(platform: .phone, presence: .away))
        let tablet = FixItPlan.awayRule(InitiatingDevice(platform: .tablet, presence: .away))
        let otherMac = FixItPlan.awayRule(InitiatingDevice(platform: .mac, presence: .away))
        let sameMac = FixItPlan.awayRule(InitiatingDevice(platform: .mac, presence: .atTarget))
        #expect(phone.contains("on a phone") && tablet.contains("on a tablet") && otherMac.contains("another Mac"))
        for rule in [phone, tablet, otherMac] { #expect(rule.contains("The owner is NOT at the computer")) }
        #expect(!sameMac.contains("NOT at the computer") && sameMac.contains("same computer"))
        for rule in [phone, tablet, otherMac, sameMac] {
            #expect(rule.contains("Do the fix yourself") && rule.contains("truly unavoidable"))
        }
    }

    // MARK: #561 one instruction

    @Test func everyRouteGetsTheSameRulesTheRealAgentAndTheCheck() throws {
        let claude = try Fixtures.session("waitingTerminal")
        let codex = try Fixtures.session("waitingTerminal", overriding: ["agent": "codex"])
        let device = InitiatingDevice(platform: .tablet, presence: .away)
        let context = FixItContext(machineName: "Studio", remote: false, initiator: device, evidence: ["the take over failed"])
        let chat = FixItPlan.prompt(for: claude, context: context)
        #expect(chat.contains("The Claude Code session") && FixItPlan.prompt(for: codex, context: context).contains("The Codex session"))
        let failure = FailureContext(failureId: nil, machineID: UUID(), machineName: "Studio", action: "start the chat", reason: "x", surface: .alert, chatID: nil)
        let other = FixItPlan.failurePrompt(failure, initiator: device, evidence: ["the take over failed"])
        for text in [chat, other] {
            #expect(text.contains(FixItPlan.awayRule(device)) && text.contains(FixItPlan.neverBlind))
            #expect(text.contains("- the take over failed") && text.contains("do not repeat a step that failed"))
            #expect(text.contains("The app checks it again itself when you are done"))
            #expect(text.contains("what was wrong and what you did"))
        }
    }

    // MARK: #567 one repair per target

    @Test func aSecondTapShowsTheRunningRepairAndALateAnswerAfterCancelIsIgnored() {
        var repairs = Repairs()
        let target = RepairTarget.chat(Self.ref)
        let first = repairs.begin(target, initiator: .away)
        let second = repairs.begin(target, initiator: .away)
        #expect(second == nil, "the second tap starts nothing")
        guard let run = first else { Issue.record("the first tap starts a repair"); return }
        repairs.note("took the chat over", for: run.id, target)
        repairs.cancel(target)
        #expect(!repairs.isCurrent(run.id, target))
        let lateAnswerTaken = repairs.set(.fixed("late"), for: run.id, target)
        #expect(!lateAnswerTaken, "a late answer of a cancelled run changes nothing")
        #expect(repairs.run(for: target)?.phase == .cancelled("Cancelled. Done before the cancel: took the chat over."))
        let again = repairs.begin(target, initiator: .away)
        #expect(again != nil && again?.id != run.id, "a tap after the end starts a new repair")
    }

    @Test func aRepairOfAnotherTargetRunsBesideAndForgettingAMachineEndsItsRepairs() {
        var repairs = Repairs()
        let other = SessionRef(machineID: UUID(), sessionID: "s2")
        let chat = repairs.begin(.chat(Self.ref), initiator: .away)
        let message = repairs.begin(.message(Self.ref, UUID()), initiator: .away)
        let otherChat = repairs.begin(.chat(other), initiator: .away)
        #expect(chat != nil && otherChat != nil)
        #expect(message != nil, "one message of the chat is its own repair")
        repairs.forget(machine: Self.ref.machineID)
        #expect(repairs.runs.keys.map(\.machineID) == [other.machineID])
    }

    // MARK: #565 the fresh checks

    @Test func aChatCountsAsGoingOnOnlyWhenItRunsOrWaitsForTheOwner() throws {
        let working = try Fixtures.session("working")
        #expect(RepairCheck.chat(working, notSent: 0, requestCannotBeTyped: false, quietFor: 10).works)
        #expect(!RepairCheck.chat(working, notSent: 0, requestCannotBeTyped: false, quietFor: RepairCheck.quietLimit).works, "quiet too long")
        #expect(!RepairCheck.chat(working, notSent: 1, requestCannotBeTyped: false, quietFor: 0).works)
        #expect(!RepairCheck.chat(working, notSent: 0, requestCannotBeTyped: true, quietFor: 0).works)
        let stalled = try Fixtures.session("working", overriding: ["stalledSince": "2027-01-15T07:50:00.000Z"])
        #expect(!RepairCheck.chat(stalled, notSent: 0, requestCannotBeTyped: false, quietFor: 0).works)
        let terminal = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "terminal"])
        #expect(!RepairCheck.chat(terminal, notSent: 0, requestCannotBeTyped: false, quietFor: 0).works, "waits at the computer")
        let phone = try Fixtures.session("waitingPermission", overriding: ["waitingFor": "permission"])
        #expect(RepairCheck.chat(phone, notSent: 0, requestCannotBeTyped: false, quietFor: 0).works, "a choice the owner makes here")
    }

    @Test func updatesComputersAndHealthAreCheckedByWhatTheComputerSays() {
        #expect(RepairCheck.update(running: "4.46.0", intended: "4.46.0", online: true).works)
        #expect(!RepairCheck.update(running: "4.45.1", intended: "4.46.0", online: true).works)
        #expect(!RepairCheck.update(running: "4.46.0", intended: "4.46.0", online: false).works)
        #expect(RepairCheck.machine(online: true, name: "Studio") == .works("Studio answers again."))
        #expect(!RepairCheck.health(MachineHealth(homesWithoutHooks: ["main"], unreadableSessions: 0), online: true).works)
        #expect(!RepairCheck.health(MachineHealth(homesWithoutHooks: [], unreadableSessions: 2), online: true).works)
        #expect(RepairCheck.health(MachineHealth(homesWithoutHooks: [], unreadableSessions: 0), online: true).works)
    }
}

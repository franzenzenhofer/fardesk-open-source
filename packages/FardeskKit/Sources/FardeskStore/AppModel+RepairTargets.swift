import FardeskModels
import Foundation

/// The steps of every repair target but the chat (`AppModel+RepairChat.swift`): a missing chat (#554), a computer that
/// stopped answering (#555), a health problem (#558) and a failure that belongs to no chat.
extension AppModel {
    func repairSteps(for run: RepairRun) -> RepairSteps? {
        switch run.target {
        case .chat(let ref): chatSteps(run, chat: ref, message: nil)
        case .message(let ref, let id): chatSteps(run, chat: ref, message: id)
        case .missingChat(let ref): missingChatSteps(ref)
        case .machine(let id): machineSteps(id)
        case .health(let id): healthSteps(id)
        case .failure(_, let machineID): run.failure.map { failureSteps($0, on: machineID) }
        case .search: searchSteps()
        case .update(let id): updateSteps(id)
        }
    }

    /// The helper chat of a computer runs in its home folder: the failure may be in a project folder.
    nonisolated static let helperHome = "~"

    private func missingChatSteps(_ ref: SessionRef) -> RepairSteps {
        RepairSteps(
            verify: { [unowned self] _ in await self.findChat(ref) },
            direct: { _ in .none },
            instruction: { [unowned self] run, evidence in
                RepairInstruction(
                    subject: "The Fardesk app cannot find the chat with session id \(ref.sessionID) on the computer \"\(self.machineName(ref.machineID))\" any more.",
                    facts: evidence.isEmpty ? [] : ["What the app already did and found:\n" + evidence.map { "- \($0)" }.joined(separator: "\n")],
                    job: ["Find out whether that session still exists (search_sessions, list_sessions, its transcript) and why the app does not list it. Make it listed again when it exists; never start a new chat in its place, and name the exact session id you found."],
                    doneMeans: "the computer lists the session with id \(ref.sessionID).", initiator: run.initiator
                ).text
            },
            helperPlace: nil,
            helperName: "Fix it: find a chat"
        )
    }

    /// Looks for the exact chat in the computer's whole list (also old chats); only the same id counts (#554).
    func findChat(_ ref: SessionRef) async -> RepairVerdict {
        guard let sessions = await allSessions(on: ref.machineID) else { return .blocked("\(machineName(ref.machineID)) does not answer.") }
        return sessions.contains { $0.id == ref.sessionID } ? .works("The chat is there again.") : .blocked("The computer does not list the chat.")
    }

    private func machineSteps(_ machineID: UUID) -> RepairSteps {
        RepairSteps(
            verify: { [unowned self] _ in
                await self.refresh(machine: machineID)
                return RepairCheck.machine(online: self.machineAnswers(machineID), name: self.machineName(machineID))
            },
            direct: { _ in .none },
            instruction: { [unowned self] run, evidence in
                RepairInstruction(
                    subject: "The paired computer \"\(self.machineName(machineID))\" does not answer the Fardesk app.",
                    facts: evidence.isEmpty ? [] : ["What the app already did and found:\n" + evidence.map { "- \($0)" }.joined(separator: "\n")],
                    job: ["Find out why it does not answer: reach it through your tools, check whether it is on the tailnet and whether its Fardesk service runs, and restart that service when it is stopped. Never pair it again and never change its pairing."],
                    doneMeans: "the computer answers the app again.", initiator: run.initiator
                ).text
            },
            helperPlace: nil,
            helperName: "Fix it: a computer"
        )
    }

    private func healthSteps(_ machineID: UUID) -> RepairSteps {
        RepairSteps(
            verify: { [unowned self] _ in
                await self.refresh(machine: machineID)
                let health = (try? self.state.machine(id: machineID))?.machine?.health
                return RepairCheck.health(health, online: self.machineAnswers(machineID))
            },
            direct: { [unowned self] _ in
                let health = (try? self.state.machine(id: machineID))?.machine?.health
                guard let health, !health.homesWithoutHooks.isEmpty else { return .none }
                return await self.repairHooks(on: machineID) ? .acted("Installed the missing approval hooks.", successor: nil) : .failed("installing the approval hooks did not work")
            },
            instruction: { [unowned self] run, evidence in
                RepairInstruction(
                    subject: "The Fardesk service on this computer (\"\(self.machineName(machineID))\") reports a health problem.",
                    facts: ["What the app already did and found:\n" + evidence.map { "- \($0)" }.joined(separator: "\n")],
                    job: ["Investigate with read-only steps first (the service's log, the transcripts it cannot read and why). Repair only what is safe and compatible (a file permission, a hook the service installs itself); never delete a transcript."],
                    doneMeans: "the service reports no health problem.", initiator: run.initiator
                ).text
            },
            helperPlace: HelperPlace(machineID: machineID, cwd: Self.helperHome, home: nil),
            helperName: "Fix it: health"
        )
    }

    /// A failure without a chat: the app cannot run the failed action again on its own, so the honest end is a helper's
    /// line plus Try again, never Fixed by guess (#565).
    private func failureSteps(_ failure: FailureContext, on machineID: UUID) -> RepairSteps {
        RepairSteps(
            verify: { [unowned self] _ in
                await self.refresh(machine: machineID)
                guard self.machineAnswers(machineID) else { return .blocked("\(failure.machineName) does not answer.") }
                return .blocked(RepairWords.tryAgainToCheck(failure.action))
            },
            direct: { _ in .none },
            instruction: { run, evidence in FixItPlan.failurePrompt(failure, initiator: run.initiator, evidence: evidence) },
            helperPlace: HelperPlace(machineID: machineID, cwd: Self.helperHome, home: nil),
            helperName: "Fix it: \(failure.action)"
        )
    }
}

/// The words of the repair progress (#566), one place.
public enum RepairWords {
    public static let nothingAnswered = "Nothing that could repair it answered within \(Int(AppModel.repairWaitLimit / 60)) minutes."

    public static func tryAgainToCheck(_ action: String) -> String {
        "Not checked yet: Try again runs \"\(action)\" once more."
    }
}

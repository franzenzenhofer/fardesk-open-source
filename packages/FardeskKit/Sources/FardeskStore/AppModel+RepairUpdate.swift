import FardeskModels
import Foundation

/// The repair of a failed update (#553): check that the machine runs the version the failed update aimed at, run the
/// update again for only that machine, and when that does not fix it, point a helper at the machine's update with a job
/// scoped to it. A healthy peer is never touched.
extension AppModel {
    func updateSteps(_ machineID: UUID) -> RepairSteps {
        RepairSteps(
            verify: { [unowned self] _ in await self.verifyUpdate(machineID) },
            direct: { [unowned self] run in
                guard await self.updateOne(machineID) else { return .none }
                return .acted("Ran the update again for only this machine.", successor: nil)
            },
            instruction: { [unowned self] run, evidence in self.updateInstruction(run, machineID: machineID, evidence: evidence) },
            helperPlace: HelperPlace(machineID: machineID, cwd: Self.helperHome, home: nil),
            helperName: "Fix it: the update"
        )
    }

    /// The fresh check (#565): only running the intended version counts, read from the machine again through the lifeline
    /// (`GET /v1/machine`, the one route every daemon of any major answers in the same shape, docs/VERSIONING.md).
    func verifyUpdate(_ machineID: UUID) async -> RepairVerdict {
        let intended = updateIntents[machineID] ?? updatePlan.source?.versionText
        guard let machine = try? await service(forMachine: machineID).machine() else {
            return RepairCheck.update(running: nil, intended: intended, online: false)
        }
        try? state.setMachine(machine, on: machineID)
        return RepairCheck.update(running: machine.version, intended: intended, online: true)
    }

    /// The one instruction (#561): the machine, what it runs, what the update aimed at and what it said when it failed.
    /// The helper inspects the failed update and repairs only in a supported, scoped way; a fleet-wide action is presented
    /// for a decision, never run on the helper's own.
    func updateInstruction(_ run: RepairRun, machineID: UUID, evidence: [String]) -> String {
        let machine = (try? state.machine(id: machineID))?.machine
        let running = machine?.version
        let intended = updateIntents[machineID] ?? updatePlan.source?.versionText
        let failed: String
        if case .failed(let message)? = machineUpdates[machineID] { failed = message } else { failed = "it never reached the new version" }
        let subject = "The update of the computer \"\(machineName(machineID))\" did not finish: it runs \(running ?? "an unknown version"), the update aimed at \(intended ?? "an unknown version"), and it said: \(failed)."
        return RepairInstruction(
            subject: subject,
            facts: evidence.isEmpty ? [] : ["What the app already did and found:\n" + evidence.map { "- \($0)" }.joined(separator: "\n")],
            job: [
                "Inspect the failed update first, read-only: the update state and its log on that machine, and why the installer stopped.",
                "Repair only with a supported, scoped step: run the update command for that machine (fardeskd update), or restart its Fardesk service when it is stopped. Never touch another machine.",
                "If only a fleet-wide update exists (one that updates every machine), do not run it: say exactly which machines it would touch and wait for the owner to decide.",
            ],
            doneMeans: "the computer runs version \(intended ?? "the newest it can reach").",
            initiator: run.initiator
        ).text
    }
}
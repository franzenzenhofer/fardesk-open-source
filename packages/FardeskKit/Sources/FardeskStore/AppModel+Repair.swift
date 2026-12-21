import FardeskModels
import Foundation

/// What a repair does for its target (`AppModel.repairSteps`): one engine runs them for every entry point (#551), so a
/// tap on any screen reaches the same recovery logic.
struct RepairSteps {
    /// The fresh check of the original operation (#565). It reads the computer again; only `works` says Fixed.
    var verify: @MainActor (RepairRun) async -> RepairVerdict
    /// What the app can do itself before any AI (a take over, a resume, one message again, an update again).
    var direct: @MainActor (RepairRun) async -> DirectRepair
    /// The one instruction for the helper or the Coordinator (#561), given what the app already did and found. Nil: no
    /// computer can reach what failed (the phone's own search index), so the repair ends with what it found.
    var instruction: (@MainActor (RepairRun, [String]) -> String)?
    /// Where a helper chat runs; nil: only the Coordinator can help.
    var helperPlace: HelperPlace?
    var helperName: String
}

/// A helper chat's place: the affected computer, a folder and a Claude home there.
struct HelperPlace: Equatable, Sendable {
    let machineID: UUID
    let cwd: String
    let home: String?
}

extension AppModel {
    /// How long a repair waits for a computer that does not answer before it gives up (#568).
    nonisolated static let repairWaitLimit: TimeInterval = 30 * 60

    /// Fix it, from every screen: starts the repair of `target`, or does nothing when one already runs (the screen shows
    /// that one, #567). It never opens another screen; the progress shows where it was tapped (#566).
    public func repair(_ target: RepairTarget, failure: FailureContext? = nil) {
        guard let run = repairs.begin(target, initiator: initiator(for: target.machineID), failure: failure) else { return }
        recordEvent("repair", "started", machineID: target.machineID)
        Task { await runRepair(run) }
    }

    public func repairRun(for target: RepairTarget) -> RepairRun? { repairs.run(for: target) }

    /// Cancel stops every further step; a late answer of the run is ignored (#567).
    public func cancelRepair(_ target: RepairTarget) { repairs.cancel(target) }

    /// The finished result goes away (the owner closed it).
    public func dismissRepair(_ target: RepairTarget) { repairs.dismiss(target) }

    /// Who tapped and whether they can reach the computer (#560).
    func initiator(for machineID: UUID?) -> InitiatingDevice {
        let host = machineID.flatMap { id in machines.endpoints.first { $0.id == id } }?.url.host
        return .at(configuration.devicePlatform, targetHost: host, ownAddresses: configuration.ownAddresses())
    }

    /// The run as the store holds it now (its successor and steps may have changed while a call waited).
    func current(_ run: RepairRun) -> RepairRun? {
        repairs.run(for: run.target).flatMap { $0.id == run.id ? $0 : nil }
    }

    /// Check, repair directly, check again, then the AI route with everything found (#562, #565).
    func runRepair(_ run: RepairRun) async {
        guard let steps = repairSteps(for: run) else {
            return finish(run, .stillBlocked("Fix it cannot reach what failed from this device any more."))
        }
        let first = await steps.verify(current(run) ?? run)
        if case .works(let words) = first { return finish(run, .fixed("Checked: \(words) Nothing needed repair.")) }
        var evidence = ["Fresh check before any step: \(first.words)"]
        guard repairs.set(.repairing, for: run.id, run.target), let now = current(run) else { return }
        switch await steps.direct(now) {
        case .none:
            break
        case .failed(let reason):
            repairs.note("tried: \(reason)", for: run.id, run.target)
            evidence.append("The app tried itself and it failed: \(reason)")
        case .acted(let words, let successor):
            if let successor { repairs.setSuccessor(successor, for: run.id, run.target) }
            repairs.note(words, for: run.id, run.target)
            guard repairs.set(.verifying, for: run.id, run.target), let acted = current(run) else { return }
            let after = await steps.verify(acted)
            if case .works(let fine) = after { return finish(run, .fixed("\(words) \(fine)")) }
            evidence += ["The app did: \(words)", "Fresh check after it: \(after.words)"]
        }
        await escalate(run, steps, evidence: evidence)
    }

    /// The AI route in the same tap (#562): a helper chat on the affected computer, else the Coordinator, else a wait for
    /// a computer to answer (#568).
    func escalate(_ run: RepairRun, _ steps: RepairSteps, evidence: [String]) async {
        guard let now = current(run), now.phase.isActive else { return }
        guard let instruction = steps.instruction else { return finish(run, .stillBlocked(evidence.joined(separator: ". ") + ".")) }
        let prompt = instruction(now, evidence)
        let place = steps.helperPlace
        let ways = FixItPlan.ways(helperMachine: place?.machineID, helperMachineOnline: place.map { machineAnswers($0.machineID) } ?? false,
                                  hub: hubMachineID, hubOnline: hubMachineID.map(machineAnswers) ?? false, coordinatorEnabled: coordinatorEnabled)
        for way in ways where current(run)?.phase.isActive == true {
            if let (helper, note) = await startHelper(way, place: place, prompt: prompt, name: steps.helperName) {
                return watchHelper(helper, of: run, note: note)
            }
        }
        guard current(run)?.phase.isActive == true else { return }
        // The wait counts from the tap, also after a reconnect that still found no way: it never grows without end.
        let until = run.startedAt.addingTimeInterval(Self.repairWaitLimit)
        guard Date() < until else { return finish(run, .stillBlocked(RepairWords.nothingAnswered)) }
        repairs.set(.waitingForConnection(until: until), for: run.id, run.target)
    }

    /// Starts the helper of one way; nil when that way did not take it (the next way is tried).
    private func startHelper(_ way: FixItPlan, place: HelperPlace?, prompt: String, name: String) async -> (SessionRef, String)? {
        switch way {
        case .onMachine(let machineID):
            let request = NewSessionRequest(cwd: place?.cwd ?? Self.helperHome, prompt: prompt, worktree: false, model: nil,
                                            permissionMode: nil, home: place?.home)
            guard let helper = await newSession(request, on: machineID) else { return nil }
            _ = await label(.rename(UTF16Limit.cut(name, to: SessionLabelName.maxLength)), helper)
            return (helper, "started a helper chat")
        case .onCoordinator(let hub):
            return await askCoordinator(prompt, on: hub).map { ($0, "asked the Coordinator") }
        }
    }

    func machineAnswers(_ machineID: UUID) -> Bool {
        (try? state.machine(id: machineID))?.isOnline == true
    }

    private func watchHelper(_ helper: SessionRef, of run: RepairRun, note: String) {
        repairs.note(note, for: run.id, run.target)
        repairs.setWatch(FixItWatch(helper: helper), for: run.id, run.target)
        repairs.set(.helping(helper: helper), for: run.id, run.target)
    }

    /// The end of a run: the result stays where Fix it was tapped (#566).
    func finish(_ run: RepairRun, _ phase: RepairPhase) {
        guard repairs.set(phase, for: run.id, run.target) else { return }
        repairs.setWatch(nil, for: run.id, run.target)
        recordEvent("repair", phase.isFixed ? "fixed" : "not fixed", machineID: run.target.machineID)
    }

    /// The helper's chat is done: the app checks the original problem itself before it says Fixed (#565).
    func verifyAfterHelper(_ run: RepairRun, said line: String) async {
        guard let steps = repairSteps(for: run), repairs.set(.verifying, for: run.id, run.target), let now = current(run) else { return }
        switch await steps.verify(now) {
        case .works(let words): finish(run, .fixed("\(words) \(line)"))
        case .blocked(let blocker): finish(run, .stillBlocked("\(blocker) \(line)"))
        }
    }

    /// A computer answered again: every repair that waited for one checks the problem again before it acts (#568).
    func continueWaitingRepairs() {
        let now = Date()
        for run in repairs.waitingForConnection {
            guard case .waitingForConnection(let until) = run.phase else { continue }
            if now > until {
                finish(run, .stillBlocked(RepairWords.nothingAnswered))
                continue
            }
            guard canReachRepair(run) else { continue }
            repairs.set(.checking, for: run.id, run.target)
            Task { await runRepair(run) }
        }
    }

    private func canReachRepair(_ run: RepairRun) -> Bool {
        let targetUp = run.target.machineID.map(machineAnswers) ?? true
        let hubUp = hubMachineID.map(machineAnswers) ?? false
        return targetUp || hubUp
    }
}

extension RepairPhase {
    var isFixed: Bool { if case .fixed = self { true } else { false } }
}

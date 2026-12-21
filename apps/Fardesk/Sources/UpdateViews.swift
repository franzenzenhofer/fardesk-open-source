import FardeskModels
import FardeskStore
import SwiftUI

/// The **Update all** button: brings every machine up to the newest release one machine has.
struct UpdateAllButton: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        Button { Task { await model.updateAll() } } label: {
            Text(model.isUpdating ? "Updating..." : "Update all").font(.body.weight(.semibold))
        }
        .buttonStyle(.fardeskSecondary)
        .disabled(model.isUpdating)
        .disabledInDemo(.machineUpdate)
        .accessibilityIdentifier("update-all")
    }
}

/// What the update of each machine says right now ("Updating...", "Updated to 4.2.0", "Failed: ..."). A failed line
/// carries Fix it beside it (#553), the same control in the list and in Settings; it still shows after the plan empties.
struct UpdateProgressLines: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        ForEach(model.state.machines.filter { model.machineUpdates[$0.id] != nil }) { machine in
            if let progress = model.machineUpdates[machine.id] {
                if case .failed = progress {
                    HStack(alignment: .firstTextBaseline, spacing: 10) {
                        Text("\(machine.shownName): \(progress.text)").font(.body)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .fixedSize(horizontal: false, vertical: true)
                        RepairButton(target: .update(machine.id))
                    }
                } else {
                    Text("\(machine.shownName): \(progress.text)").font(.body)
                }
            }
        }
    }
}

/// The notice at the top of the list, only while an update exists or runs: which machines, from which version to
/// which, what the update does, then the calm **Update all** button and, below it, the way to talk it through with
/// the coordinator first.
struct UpdateLine: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let plan = model.updatePlan
        if model.showsUpdateLine {
            VStack(alignment: .leading, spacing: 8) {
                Text(plan.headline ?? (model.isUpdating ? "Updating machines" : "Update did not finish"))
                    .font(.body.weight(.semibold))
                ForEach(plan.machineLines, id: \.self) { Text($0).font(.body) }
                if let explanation = plan.explanation {
                    Text(explanation).font(.body).foregroundStyle(.secondary)
                }
                UpdateProgressLines()
                if !plan.isEmpty {
                    UpdateAllButton()
                    TalkAboutUpdateButton(plan: plan)
                }
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("update-line")
        }
    }
}

/// "Talk with the coordinator about this": opens the coordinator chat with the facts of the update. Nothing is
/// updated by the tap; the coordinator updates only when told to in that chat.
private struct TalkAboutUpdateButton: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    let plan: UpdatePlan
    @State private var isOpening = false
    @State private var opened = 0

    var body: some View {
        if let hub = model.coordinatorForImages, let prompt = plan.coordinatorPrompt {
            Button { open(prompt, on: hub) } label: {
                Text(isOpening ? "Opening the coordinator..." : "Talk with the coordinator about this")
                    .font(.body)
                    .underline()
            }
            .buttonStyle(.plain)
            .disabled(isOpening || model.isUpdating)
            .disabledInDemo(.machineUpdate)
            .haptic(Haptics.lightActionChosen, trigger: opened)
            .accessibilityIdentifier("update-talk-coordinator")
        }
    }

    private func open(_ prompt: String, on hub: UUID) {
        isOpening = true
        opened += 1
        Task {
            if let ref = await model.askCoordinator(prompt, on: hub) { coordinator.selection = ref }
            isOpening = false
        }
    }
}

/// Settings > Machines: the row "N machines can be updated" with the button, and each machine's progress.
struct UpdateSettingsRow: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let plan = model.updatePlan
        if let summary = plan.summary {
            HStack {
                Text(summary).font(.body)
                Spacer(minLength: 8)
                UpdateAllButton()
            }
        }
        UpdateProgressLines()
    }
}

/// The line under a machine in Settings: its version, and what is to do about it.
struct MachineVersionLine: View {
    @Environment(AppModel.self) private var model
    let machine: MachineState

    var body: some View {
        if let info = machine.machine {
            Text(text(info)).font(.body).foregroundStyle(.secondary)
        }
    }

    private func text(_ info: Machine) -> String {
        if let mismatch = info.contractVersion.mismatchText { return mismatch }
        if let progress = model.machineUpdates[machine.id] { return "\(info.version), \(progress.text)" }
        return model.updatePlan.needsUpdate(machine.id) ? "\(info.version), update available" : info.version
    }
}

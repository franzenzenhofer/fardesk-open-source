import FardeskStore
import SwiftUI

/// The button of the empty states: the same pairing sheet as Settings > Add machine.
private struct PairComputerButton: View {
    @State private var pairing = false

    var body: some View {
        Button("Pair a computer") { pairing = true }
            .buttonStyle(.fardeskSecondary)
            .accessibilityIdentifier("pair-a-computer")
            .sheet(isPresented: $pairing) { PairingSheet() }
    }
}

/// Nothing is paired and there is no hub: said at once, never a skeleton that waits for nothing.
struct NoComputerView: View {
    var body: some View {
        VStack(spacing: 16) {
            ContentUnavailableView("No computer paired", systemImage: "desktopcomputer")
            PairComputerButton()
        }
        .frame(maxWidth: .infinity)
        .listRowBackground(Color.clear)
        .selectionDisabled()
        .accessibilityIdentifier("no-computer")
    }
}

/// Skeleton rows while the computers connect, with a deadline: after `deadline` seconds with still no chat the rows are
/// replaced by one line that says no computer answers, and the way to pair.
struct WaitingRows: View {
    @Environment(AppModel.self) private var model
    static let deadline = 5
    @State private var late = false

    var body: some View {
        Group {
            if late {
                VStack(alignment: .leading, spacing: 12) {
                    Text("No computer answers yet.").font(.body.weight(.semibold))
                    // Each computer by name with its own Fix it (#555): it checks, reconnects, and waits for it to answer.
                    ForEach(offlineMachines) { machine in
                        HStack(spacing: 10) {
                            Text(machine.shownName).font(.body).lineLimit(1)
                            Spacer(minLength: 0)
                            RepairButton(target: .machine(machine.id))
                        }
                    }
                    if !model.isHubMode { PairComputerButton() }
                }
                .accessibilityIdentifier("no-answer")
            } else {
                SkeletonRows(count: 4)
            }
        }
        .listRowBackground(Color.clear)
        .selectionDisabled()
        .task {
            if (try? await Task.sleep(for: .seconds(Self.deadline))) != nil { late = true }
        }
    }

    private var offlineMachines: [MachineState] {
        model.state.machines.filter { !$0.isOnline }
    }
}

/// "2 more computers: Studio, Laptop. Scan your hub's code to get them all." after pairing one computer of several.
struct UnpairedPeersCard: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        let names = model.missingPeerNames
        if !model.isHubMode, !names.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("\(Plural.count(names.count, "more computer")): \(names.joined(separator: ", ")). Scan your hub's code to get them all.")
                    .font(.body)
                Button("Dismiss") { model.dismissUnpairedPeers() }
                    .buttonStyle(.fardeskSecondary)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("unpaired-peers")
        }
    }
}

import FardeskModels
import FardeskStore
import SwiftUI

/// One machine: header with online dot, why it is not fully online (one line under it), then the sessions the daemon
/// lists (what goes on, recent stopped ones, pinned ones) and, when it has older chats, the "Older chats" row.
struct MachineSection: View {
    @Environment(AppModel.self) private var model
    @Environment(SharedClock.self) private var clock
    @Environment(\.rowLook) private var look
    let machine: MachineState
    /// The list's kept row values: a row's value is built again only when its own inputs changed.
    let rowValues: SessionRowValues
    /// The agent or home chosen in the list filter; nil shows every session.
    let homeFilter: ListFilter?
    /// The filter menu's groups, to name the filter in the line under a computer it empties.
    let filterGroups: [ListFilterGroup]
    /// Everything, or only the chats that need the owner (the "N need you" button).
    let scope: ListScope
    @State private var isExpanded = true

    private var presentation: MachinePresentation { MachinePresentation(machine: machine, now: clock.now) }

    var body: some View {
        // One rule with the count "N need you" (`MachineState.section`): the scope shows every chat the count counts,
        // and a filter that hides every chat of this computer says so in one line under its header (#259).
        let content = machine.section(by: homeFilter, scope: scope, groups: filterGroups)
        if content.isShown { section(content) }
    }

    private func section(_ content: MachineSectionContent) -> some View {
        let sessions = content.rows
        return Section {
            // Under "Only chats that need you" a folded computer shows its rows too: the filter must never look empty.
            if isExpanded || scope == .needsYou, !model.runsDifferentVersion(machine.id) {
                if let line = content.filterLine { FilterHidesChatsLine(text: line, machineName: presentation.name) }
                ForEach(sessions) { row($0, isLast: !machine.isOnline && $0.id == sessions.last?.id) }
                if scope == .all, machine.isOnline, model.hasOlderChats(on: machine) { OlderChatsRow(machineID: machine.id) }
            }
        } header: {
            VStack(alignment: .leading, spacing: 2) {
                Button { withAnimation(Motion.state) { isExpanded.toggle() } } label: {
                    MachineHeader(presentation: presentation, isExpanded: isExpanded)
                }
                .buttonStyle(.plain)
                .accessibilityIdentifier("machine-header-\(presentation.name)")
                .accessibilityHint("Shows or hides its chats.")
                if machine.connection != .connecting, let reason = model.offlineReason(for: machine) { OfflineReasonLine(reason: reason, machineID: machine.id) }
                MachineHealthLines(machine: machine)
                if let mismatch = machine.machine?.contractVersion.mismatchText {
                    Text(mismatch).font(.body).foregroundStyle(.primary).textCase(nil)
                    if model.updatePlan.needsUpdate(machine.id) { UpdateAllButton().textCase(nil) }
                }
            }
            .id(MachineAnchor.id(machine.id))
            .task(id: machine.isOnline) { if machine.isOnline { await model.readOlderChatsIfUnknown(on: machine.id) } }
        }
    }

    /// Inset dividers between rows only: none above the first row, none below the last (owner design kit). The List
    /// calls this only for the rows it shows (and the few it prepares around them), so only those values are looked up.
    private func row(_ session: SessionSummary, isLast: Bool) -> some View {
        let ref = SessionRef(machineID: machine.id, sessionID: session.id)
        let value = rowValues.value(for: ref, SessionRowInputs(session: session, on: machine, look: look, now: clock.now))
        // The row is not wrapped (no `.equatable()`): its tag, its insets and its swipes are set inside the row, and the
        // List reads them only from a row it can see into. Wrapped, a tap on a row opened nothing and the rows got the
        // List's own insets (owner, 2026-12-01).
        return SessionRow(ref: ref, session: session, value: value)
            .opacity(presentation.isDimmed ? 0.5 : 1)
            .listRowSeparator(.hidden, edges: .top)
            .listRowSeparator(isLast ? .hidden : .visible, edges: .bottom)
    }
}

/// "No chats in Work": the chosen filter hides every chat of this computer (#259). Without it the header stood alone.
private struct FilterHidesChatsLine: View {
    let text: String
    let machineName: String

    var body: some View {
        Text(text)
            .font(.subheadline)
            .foregroundStyle(.secondary)
            .lineLimit(2)
            .frame(maxWidth: .infinity, minHeight: 32, alignment: .leading)
            .selectionDisabled()
            .accessibilityIdentifier("filter-hides-chats-\(machineName)")
    }
}

private struct MachineHeader: View {
    let presentation: MachinePresentation
    let isExpanded: Bool

    var body: some View {
        HStack(spacing: 6) {
            Text(presentation.name).font(.headline).foregroundStyle(.secondary)
            Spacer(minLength: 8)
            MachineStatusBadge(presentation: presentation, onlineWord: false)
            if let offlineSince = presentation.offlineSinceLabel {
                Text("\u{00B7} \(offlineSince)").font(.subheadline).foregroundStyle(.secondary)
            }
            if let latency = presentation.latencyLabel {
                Text(latency).font(.subheadline).foregroundStyle(.secondary)
            }
            Image(systemName: "chevron.down")
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
                .rotationEffect(.degrees(isExpanded ? 0 : -90))
        }
        .textCase(nil)
        .contentShape(.rect)
    }
}

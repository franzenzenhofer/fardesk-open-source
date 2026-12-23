import FardeskModels
import FardeskStore
import SwiftUI

/// The navigation title: the project name over "machine, folder, status". A status dot, no spinner. Tapping it
/// opens everything known about the session.
struct SessionTitleView: View {
    @Environment(SessionCoordinator.self) private var coordinator
    let ref: SessionRef
    let title: String
    let line: SessionHeaderLine
    let session: SessionSummary
    let machineName: String

    var body: some View {
        Button { coordinator.infoTarget = ref } label: {
            VStack(spacing: 2) {
                Text(title).font(.headline).lineLimit(1)
                // The status word is cut last ("Worki..." next to the Actions button, owner's phone 2026-11-24): the
                // rest of the line gives way first, then the long words give way to the short ones ("Needs you at the
                // computer" ran under Back and Actions at 320 pt, 2026-12-02), and only then the short ones end in "...".
                // The line never grows wider than the room between the bar's buttons.
                ViewThatFits(in: .horizontal) {
                    statusLine(line.statusLabel, withLead: true)
                    statusLine(line.statusLabel)
                    statusLine(line.shortStatusLabel)
                    statusLine(line.shortStatusLabel, cuts: true)
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
            }
            #if os(macOS)
            // The Mac's bar draws this item in a capsule exactly as wide as the item, and its round ends cut off the
            // ends of the state line, the dot at the left and the folder at the right ("~/code/api-gatewa", #253).
            // The Mac's bar never squeezes the item (a narrow window moves it into the bar's overflow menu), so room
            // for the round ends is all the line needs.
            .padding(.horizontal, Self.capsuleEnds)
            #endif
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("session-title")
        .accessibilityHint("Shows everything about this chat")
        #if DEBUG
        .onAppear { if DebugFlags.screen == "info" { coordinator.infoTarget = ref } }
        #endif
        .sheet(isPresented: showsInfo) {
            if session.isCoordinatorChat {
                CoordinatorInfoSheet(ref: ref, session: session, machineName: machineName)
            } else {
                SessionInfoSheet(ref: ref, title: title, session: session, machineName: machineName)
            }
        }
    }

    #if os(macOS)
    /// Room on each side for the round ends of the bar capsule: the dot and the folder stay whole (checked in the
    /// window server's picture of the Mac window, 2026-12-02).
    private static let capsuleEnds: CGFloat = 14
    #endif

    private func statusLine(_ label: String, withLead: Bool = false, cuts: Bool = false) -> some View {
        HStack(spacing: 5) {
            StatusDotWord(badge: SessionBadge(session: session), label: label, cuts: cuts)
            if withLead { Text(FeedSymbol.separator + line.leadText).lineLimit(1).fixedSize() }
        }
    }

    private var showsInfo: Binding<Bool> {
        Binding(get: { coordinator.infoTarget == ref }, set: { if !$0 { coordinator.infoTarget = nil } })
    }
}

/// The full name and every fact about a session, in one sheet.
struct SessionInfoSheet: View {
    let ref: SessionRef
    let title: String
    let session: SessionSummary
    let machineName: String

    var body: some View {
        NavigationStack {
            List {
                Section { Text(title).font(.title3.weight(.semibold)).textSelection(.enabled) }
                SessionLabelEditor(ref: ref, session: session)
                SessionFactsSection(ref: ref, session: session, machineName: machineName)
                if !session.summary.isEmpty {
                    Section("Last step") { Text(session.summary).textSelection(.enabled) }
                }
            }
            .doneSheetBar(ChatActionWords.editChat)
        }
    }
}

/// Every fact about a session, one per line.
struct SessionFactsSection: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    let session: SessionSummary
    let machineName: String

    var body: some View {
        Section {
            ForEach(SessionFacts(session: session, machineName: machineName, agents: model.agents(on: ref.machineID)).rows, id: \.label) { row in
                LabeledContent(row.label) { Text(row.value).textSelection(.enabled).multilineTextAlignment(.trailing) }
            }
        }
    }
}

import FardeskStore
import SwiftUI

/// The details screen of one message (#186), from "Info" in its long-press menu: a plain list in black and white,
/// drawn only from `MessageDetails`. The state colour stands only on the mark (the footer's own `DeliveryMarkView`) and
/// on "Not sent". It reads the message's facts each time it draws, so it follows the message while it is open, and the
/// relative times move on with the clock. The Mac shows the same screen.
struct MessageDetailsSheet: View {
    @Environment(AppModel.self) private var model
    let subject: MessageDetailsSubject
    /// The chat whose feed the message is in; nil outside a chat's feed.
    let ref: SessionRef?

    var body: some View {
        let facts = model.messageDetailsFacts(subject, in: ref)
        NavigationStack {
            TimelineView(.periodic(from: .now, by: 5)) { context in
                MessageDetailsList(details: facts.map { MessageDetails($0, now: context.date) })
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        #if os(macOS)
        .frame(minWidth: 420, minHeight: 400)
        #endif
        .accessibilityIdentifier("message-details-sheet")
    }
}

private struct MessageDetailsList: View {
    let details: MessageDetails?

    var body: some View {
        List {
            if let details {
                ForEach(Array(details.sections.enumerated()), id: \.offset) { _, section in
                    Section {
                        ForEach(Array(section.rows.enumerated()), id: \.offset) { _, row in MessageDetailsRow(row: row) }
                    } header: {
                        if let title = section.title { Text(title) }
                    }
                }
                if let note = details.note {
                    Text(note).font(.footnote).foregroundStyle(.secondary).accessibilityIdentifier("message-details-note")
                }
            } else {
                Text("This message is no longer here.").foregroundStyle(.secondary)
            }
        }
        .doneSheetBar(details?.title ?? MessageDetails.ownTitle, doneID: "message-details-done")
    }
}

/// One row: the mark, the label and its words under it (they wrap), and on the right the relative time over the clock
/// time. The time column keeps its size, so a long reason or computer name wraps instead of pushing it off a 320 pt row.
private struct MessageDetailsRow: View {
    let row: MessageDetails.Row

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 8) {
            if let mark = row.mark { DeliveryMarkView(mark: mark) }
            VStack(alignment: .leading, spacing: 2) {
                Text(row.label).foregroundStyle(row.isFailure ? StateColor.broken : Color.primary)
                if let value = row.value {
                    Text(value).font(.subheadline).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if let time = row.time, let relative = row.relative {
                VStack(alignment: .trailing, spacing: 2) {
                    Text(relative)
                    Text(time, format: .dateTime.hour().minute())
                }
                .font(.subheadline)
                .foregroundStyle(.secondary)
                .fixedSize()
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("message-details-row")
    }
}

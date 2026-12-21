import FardeskStore
import SwiftUI

/// A chat's state as a dot and a word in the colour of its list badge (`SessionBadge.colourHex`, the one mapping), so
/// the title of the chat and its row never disagree (owner, 2026-11-25).
struct StatusDotWord: View {
    let badge: SessionBadge
    let label: String
    /// The words end in "..." where the line is narrower than them; the dot always stays. Else they are never cut.
    var cuts = false

    var body: some View {
        let colour = Color(hex: badge.colourHex)
        HStack(spacing: 5) {
            Circle().fill(colour).frame(width: 8, height: 8)
            Text(label).foregroundStyle(colour).lineLimit(1).truncationMode(.tail).fixedSize(horizontal: !cuts, vertical: false)
        }
    }
}

/// The first line of the Machines screen while the hub is connecting or does not answer.
struct HubStatusRow: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if let status = model.hubStatus, let text = model.hubBannerText {
            HStack(spacing: 12) {
                if status.showsSpinner {
                    Spinner()
                } else {
                    Image(systemName: "wifi.exclamationmark").foregroundStyle(StateColor.color(StateTone(hub: status)))
                }
                Text(text).font(.body)
            }
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("hub-status")
        }
    }
}

extension EnvironmentValues {
    /// The place a notice of a tap belongs to (#202): the chat on screen inside a chat, else the list.
    @Entry var noticeScope: NoticeScope = .list
}

/// The latest action of one place, in that place: a line in a session's feed or at the top of the list. A
/// spinner while it runs, then a check or a red cross; a failure stays until "Dismiss". It is a row in the flow, never
/// over the app (chat feel spec 5.5): it slides and fades in and out with the state preset, and a new notice takes the
/// place of the one shown, its words fading over. How long it stays is `NoticeClock`.
struct NoticeRow: View {
    @Environment(AppModel.self) private var model
    let scope: NoticeScope
    /// The edge it slides in from: the top at the head of the list, the bottom at the end of a chat or above a field.
    var edge: Edge = .bottom

    var body: some View {
        line.animation(Motion.state, value: model.notices[scope]?.id)
    }

    @ViewBuilder private var line: some View {
        if let notice = model.notices[scope] {
            NoticeLine(notice: notice, scope: scope)
                .transition(.move(edge: edge).combined(with: .opacity))
        }
    }
}

/// The list's notice as the first section of a list screen (the chat list, Older chats), only while there is one.
struct ListNoticeSection: View {
    @Environment(AppModel.self) private var model

    var body: some View {
        if model.notices[.list] != nil { Section { NoticeRow(scope: .list, edge: .top) } }
    }
}

private struct NoticeLine: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    let notice: ActionFeedback
    let scope: NoticeScope

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            line
            // A failure of a computer: Try again, and Report when it was recorded.
            if notice.state == .failed, let failure = notice.failure {
                FailureWaysView(failure: failure) { model.dismissNotice(in: scope) }
            } else if notice.state == .failed, let target = notice.repair {
                // A local failure with no computer record still offers Fix it (#559).
                RepairButton(target: target)
            }
        }
    }

    private var line: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Group {
                switch notice.state {
                case .running: Spinner(size: .small)
                case .succeeded: Image(systemName: "checkmark.circle.fill")
                case .failed: Image(systemName: "xmark.circle.fill")
                case .info: Image(systemName: "info.circle")
                }
            }
            .foregroundStyle(StateColor.color(StateTone(notice: notice.state)))
            Text(notice.text).font(.subheadline).foregroundStyle(.secondary)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let helper = notice.opens {
                Button("Open") {
                    model.dismissNotice(in: scope)
                    coordinator.selection = helper
                }
                .font(.subheadline)
                .buttonStyle(.borderless)
            }
            if notice.state == .failed || notice.opens != nil {
                Button("Dismiss") { model.dismissNotice(in: scope) }
                    .font(.subheadline)
                    .buttonStyle(.borderless)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("notice-row")
    }
}

/// What is happening for a session, step by step.
struct StepLogView: View {
    let log: StepLog

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            ForEach(log.steps) { step in
                HStack(alignment: .firstTextBaseline, spacing: 10) {
                    if let symbol = step.symbolName {
                        Image(systemName: symbol).foregroundStyle(StateColor.color(StateTone(step: step.state)))
                    } else {
                        Spinner(size: .small)
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text(step.displayText).font(.body).foregroundStyle(step.symbolName == nil ? .primary : .secondary)
                        // A failed step of a computer: Try again, and Report when it was recorded.
                        if let failure = step.failure { FailureWaysView(failure: failure) }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding()
        .background(.secondary.opacity(0.1), in: .rect(cornerRadius: 16))
        .accessibilityIdentifier("step-log")
    }
}

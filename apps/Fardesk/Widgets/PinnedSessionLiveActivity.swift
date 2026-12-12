import ActivityKit
import FardeskModels
import FardeskStore
import SwiftUI
import WidgetKit

/// The Dynamic Island and Lock Screen presentation of the pinned session.
struct PinnedSessionLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FardeskActivityAttributes.self) { context in
            let redacted = isRedacted(context)
            PinnedSessionLockScreen(content: shown(context, redacted: redacted), redacted: redacted)
                .padding()
        } dynamicIsland: { context in
            // Decided once per render: a lock time passing between two reads must not hide the title but not the lines.
            let redacted = isRedacted(context)
            let content = shown(context, redacted: redacted)
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    SessionStatusIcon(content: context.state)
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(content.projectName).font(.headline).lineLimit(1)
                }
                DynamicIslandExpandedRegion(.trailing) {
                    Text(context.state.statusLabel).font(.caption).foregroundStyle(.secondary)
                }
                DynamicIslandExpandedRegion(.bottom) {
                    SessionDetailLines(content: content, redacted: redacted)
                }
            } compactLeading: {
                SessionStatusIcon(content: context.state)
            } compactTrailing: {
                Text(content.projectName).lineLimit(1).frame(maxWidth: 60)
            } minimal: {
                SessionStatusIcon(content: context.state)
            }
        }
    }

    /// Stale (the app lock time passed, PLAN-APP-LOCK.md) or the snapshot says locked: status only, no project, machine or tool.
    private func isRedacted(_ context: ActivityViewContext<FardeskActivityAttributes>) -> Bool {
        context.isStale || LockSnapshotStore.appGroup?.isLocked(at: .now) == true
    }

    private func shown(_ context: ActivityViewContext<FardeskActivityAttributes>, redacted: Bool) -> LiveActivityContent {
        redacted ? context.state.redactedForLock() : context.state
    }
}

private struct PinnedSessionLockScreen: View {
    let content: LiveActivityContent
    let redacted: Bool

    var body: some View {
        HStack(alignment: .top, spacing: 12) {
            SessionStatusIcon(content: content)
            VStack(alignment: .leading, spacing: 2) {
                Text(content.projectName).font(.headline).lineLimit(1)
                SessionDetailLines(content: content, redacted: redacted)
            }
            Spacer(minLength: 0)
        }
    }
}

private struct SessionDetailLines: View {
    let content: LiveActivityContent
    var redacted = false

    var body: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(redacted ? content.statusLabel : "\(content.machineName)\(FeedSymbol.separator)\(content.statusLabel)")
                .font(.subheadline)
                .foregroundStyle(.secondary)
            if let tool = content.lastToolTitle {
                Text(tool).font(.caption).lineLimit(1)
            }
        }
    }
}

private struct SessionStatusIcon: View {
    let content: LiveActivityContent

    var body: some View {
        Image(systemName: content.isWaiting ? FardeskSymbol.waiting : FardeskSymbol.working)
            .foregroundStyle(StateColor.color(content.isWaiting ? .needsYou : .ok))
    }
}

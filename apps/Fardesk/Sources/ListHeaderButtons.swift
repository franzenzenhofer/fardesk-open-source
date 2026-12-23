import FardeskStore
import SwiftUI

/// The list header (owner, 2026-11-26: "settings must be part of it, never slides left or right"): filter, notifications,
/// settings, each a fixed 44 pt icon, in this order; the Coordinator is the first chat of the list (owner, 2026-12-23). They are ONE toolbar item, so
/// the system can never move a part of them into a "..." overflow menu, also not on a narrow screen (Display Zoom,
/// 320 pt). Nothing else goes into the list header: "New" floats at the bottom right of the list.
struct ListHeaderButtons: View {
    @Environment(SessionCoordinator.self) private var coordinator
    let filterGroups: [ListFilterGroup]
    @Binding var homeFilter: ListFilter?

    /// Three icons of `ToolbarIcon.side` each: the most the header ever holds.
    static let maxIcons = 3

    var body: some View {
        HStack(spacing: 0) {
            if ListFilters.isWorthShowing(filterGroups) {
                HomeFilterMenu(groups: filterGroups, selection: $homeFilter)
            }
            PauseMenu()
            Button { coordinator.showsSettings = true } label: { ToolbarIcon(systemName: "gearshape") }
                .accessibilityLabel("Settings")
                .accessibilityIdentifier("settings-button")
        }
        // No identifier on the group: it would replace the identifiers of the buttons inside.
        .fixedSize()
    }
}

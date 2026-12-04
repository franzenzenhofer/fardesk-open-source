import FardeskStore
import SwiftUI

/// The list header (owner, 2026-11-26: "exactly 4 elements, settings must be part of it, never slides left or right"):
/// filter, Coordinator, notifications, settings, each a fixed 44 pt icon, in this order. They are ONE toolbar item, so
/// the system can never move a part of them into a "..." overflow menu, also not on a narrow screen (Display Zoom,
/// 320 pt). Nothing else goes into the list header: "New" floats at the bottom right of the list.
struct ListHeaderButtons: View {
    @Environment(AppModel.self) private var model
    @Environment(SessionCoordinator.self) private var coordinator
    let filterGroups: [ListFilterGroup]
    @Binding var homeFilter: ListFilter?

    /// Four icons of `ToolbarIcon.side` each: the most the header ever holds.
    static let maxIcons = 4

    var body: some View {
        HStack(spacing: 0) {
            if ListFilters.isWorthShowing(filterGroups) {
                HomeFilterMenu(groups: filterGroups, selection: $homeFilter)
            }
            if let button = model.coordinatorButton {
                CoordinatorToolbarButton(button: button)
            }
            PauseMenu()
            Button { coordinator.showsSettings = true } label: { ToolbarIcon(systemName: "gearshape") }
                .accessibilityLabel("Settings")
                .accessibilityIdentifier("settings-button")
        }
        // No identifier on the group: it would replace the identifiers of the four buttons inside.
        .fixedSize()
    }
}

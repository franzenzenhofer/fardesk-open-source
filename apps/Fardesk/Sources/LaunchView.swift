import FardeskStore
import SwiftUI

/// The first screen of every launch: what the app is doing, never the login screen while the stored login is checked.
/// A paired app shows the shape of the list it is about to show, so the screen does not change shape twice.
struct LaunchView: View {
    private static let skeletonRows = 4

    @Environment(AppModel.self) private var model

    var body: some View {
        Group {
            if model.looksPaired {
                SkeletonRows(count: Self.skeletonRows).frame(maxHeight: .infinity, alignment: .top)
            } else {
                SpinnerLine(size: .regular, axis: .vertical, spacing: 16) {
                    Text("Starting Fardesk...").font(.body).foregroundStyle(.secondary)
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("launch-view")
    }
}

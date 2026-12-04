import FardeskStore
import SwiftUI

/// The bell in the Machines toolbar: pause every machine's pushes for an hour, until 8:00, or resume.
struct PauseMenu: View {
    @Environment(AppModel.self) private var model
    @Environment(SharedClock.self) private var clock

    var body: some View {
        let paused = PausePresentation.label(pausedUntil: model.pausedUntil, now: clock.now)
        Menu {
            if let paused { Text(paused) }
            Button(PausePresentation.oneHourTitle, systemImage: "bell.slash") { pause(PausePresentation.oneHour) }
            Button(PausePresentation.morningTitle, systemImage: "moon") {
                pause(PausePresentation.minutes(untilHour: PausePresentation.morningHour, now: Date()))
            }
            Button(PausePresentation.resumeTitle, systemImage: "bell") { pause(0) }
        } label: {
            // Always one icon wide: the pause time stands in the menu, a text here would push the header off its width.
            ToolbarIcon(systemName: paused == nil ? "bell" : "bell.slash.fill")
        }
        .accessibilityLabel(paused ?? "Notifications")
    }

    private func pause(_ minutes: Int) {
        Task { await BiometricGate.run(.pause) { await model.pauseNotifications(minutes: minutes) } }
    }
}

import FardeskModels
import FardeskStore
import SwiftUI

/// One toggle per notification type; every change re-registers this device.
struct NotificationsSection: View {
    var body: some View {
        #if os(macOS)
        Section {
            Text("Fardesk on the Mac gets no notifications. Choose them on your iPhone or iPad.")
                .font(.body)
                .accessibilityIdentifier("notifications-not-on-mac")
        } header: {
            Text("Tell me when")
        }
        #else
        Section {
            ForEach(NotificationPreferences.allTypes, id: \.self) { NotificationToggle(type: $0) }
        } header: {
            Text("Tell me when")
        } footer: {
            SettingsFooter("Choose which events notify this device.")
        }
        #endif
    }
}

private struct NotificationToggle: View {
    let type: NotificationType
    @AppStorage private var isOn: Bool

    init(type: NotificationType) {
        self.type = type
        _isOn = AppStorage(wrappedValue: true, NotificationPreferences.key(for: type))
    }

    var body: some View {
        Toggle(NotificationPreferences.label(for: type), isOn: $isOn)
            .onChange(of: isOn) { Task { await AppServices.shared.registerStoredToken() } }
            .disabledInDemo(.notificationSettings)
    }
}

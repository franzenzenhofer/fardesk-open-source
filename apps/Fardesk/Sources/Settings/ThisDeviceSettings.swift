import FardeskStore
import SwiftUI
import UserNotifications

/// Settings > This device: how this device is called on the machines, and whether notifications can reach it.
struct ThisDeviceSettings: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @State private var registration: Registration?
    @Environment(\.scenePhase) private var scenePhase
    @State private var pairedSince = PairedSince()

    /// Where notifications stand on this device, in words a non-specialist can act on.
    enum Registration: Equatable {
        case on
        case waiting
        case blocked
        case notAsked
        /// The Mac app registers for no push at all: it has no notification state to show.
        case notOnThisMac

        var text: String {
            switch self {
            case .notOnThisMac: "Not on this Mac"
            case .on: "On"
            case .waiting: "Waiting for Apple"
            case .blocked: "Off in System Settings"
            case .notAsked: "Not asked yet"
            }
        }

        var explanation: String {
            switch self {
            case .notOnThisMac: "Fardesk on the Mac gets no notifications. They go to your iPhone or iPad."
            case .on: "Notifications can reach this device."
            case .waiting: "Allowed. Apple has not sent this device its address yet. Wait a moment."
            case .blocked: "Notifications are off. Turn them on in System Settings."
            case .notAsked: "Fardesk asks for permission when you first pair a machine."
            }
        }

        static func from(_ status: UNAuthorizationStatus, hasToken: Bool) -> Registration {
            switch status {
            case .denied: .blocked
            case .notDetermined: .notAsked
            default: hasToken ? .on : .waiting
            }
        }
    }

    var body: some View {
        List {
            Section {
                LabeledContent("Name", value: model.deviceName)
                LabeledContent("Notifications", value: registration?.text ?? "Checking...")
            } footer: {
                SettingsFooter(registration?.explanation ?? "The name is how your machines list this device.")
            }
            if !pairedSince.rows.isEmpty {
                Section {
                    ForEach(pairedSince.rows) { item in
                        LabeledContent(item.machine, value: item.since.formatted(date: .abbreviated, time: .omitted))
                    }
                } header: {
                    Text("Paired since")
                }
            }
            if registration == .blocked, let url = Self.systemSettingsURL {
                Section { Button("Open System Settings") { openURL(url) } }
            }
        }
        .settingsTitle("This device")
        // Read again each time the app comes back to the front: the owner may have just turned notifications on in
        // System Settings, and this screen does not appear again for that.
        .task(id: scenePhase) {
            #if os(macOS)
            registration = .notOnThisMac
            #else
            guard scenePhase == .active else { return }
            let status = await UNUserNotificationCenter.current().notificationSettings().authorizationStatus
            registration = .from(status, hasToken: AppServices.shared.apnsToken != nil)
            #endif
        }
        .task(id: model.isDemo) { await readPairedSince() }
    }

    /// When each machine first knew this device: the machine's own list of signed-in devices, this device's row.
    private func readPairedSince() async {
        guard !model.isDemo else { return }
        for await machine in model.deviceUpdates() { pairedSince.apply(machine) }
    }

    private static var systemSettingsURL: URL? {
        #if os(iOS)
        URL(string: UIApplication.openSettingsURLString)
        #else
        URL(string: "x-apple.systempreferences:com.apple.Notifications-Settings.extension")
        #endif
    }
}

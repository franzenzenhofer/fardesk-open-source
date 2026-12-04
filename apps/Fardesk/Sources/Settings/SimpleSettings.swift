import FardeskStore
import SwiftUI

/// Settings > Appearance.
struct AppearanceSettings: View {
    @AppStorage(ColourCoding.key) private var automaticColours = ColourCoding.defaultValue
    @AppStorage(DefaultPictureStyle.key) private var pictureStyle = DefaultPictureStyle.defaultValue

    var body: some View {
        List {
            Section {
                Picker("Pictures", selection: $pictureStyle) {
                    ForEach(DefaultPictureStyle.allCases) { Text($0.title).tag($0) }
                }
                .accessibilityIdentifier("settings-default-pictures")
            } footer: {
                SettingsFooter("Chats without a picture show an emoji on a colour, or an abstract pattern. Your own pictures always stay.")
            }
            Section {
                Toggle("Automatic colours", isOn: $automaticColours).accessibilityIdentifier("settings-automatic-colours")
            } footer: {
                SettingsFooter("Gives every chat a colour. Your own colours always stay.")
            }
        }
        .settingsTitle("Appearance")
    }
}

/// Settings > Voice.
struct VoiceSettingsView: View {
    var body: some View {
        List {
            Section {
                ReadAloudRow()
                VoiceAttachRow()
            } footer: {
                SettingsFooter("Read replies aloud speaks new answers. Hands-free then listens for your answer. Attaching the recording sends your voice message with its text.")
            }
        }
        .settingsTitle("Voice")
    }
}

/// Settings > Security: the app lock, and the devices signed in on each machine.
struct SecuritySettings: View {
    var body: some View {
        List {
            AppLockSettingsSection(lock: AppServices.shared.lock)
            DevicesSection().disabledInDemo(.devices)
        }
        .settingsTitle("Security")
    }
}

/// Settings > About: the app version, each machine's daemon version, and where the source code is.
struct AboutSettings: View {
    private static let sourceURL = URL(string: "https://github.com/franzenzenhofer/fardesk-open-source")

    @Environment(AppModel.self) private var model

    private var version: String {
        let info = Bundle.main.infoDictionary
        let short = info?["CFBundleShortVersionString"] as? String ?? "?"
        let build = info?["CFBundleVersion"] as? String ?? "?"
        return "\(short) (\(build))"
    }

    var body: some View {
        List {
            Section {
                LabeledContent("Fardesk", value: version)
                ForEach(model.state.machines) { machine in
                    if let info = machine.machine {
                        LabeledContent("Daemon on \(machine.shownName)", value: info.version)
                    }
                }
            }
            if let url = Self.sourceURL {
                Section {
                    Link("github.com/franzenzenhofer/fardesk-open-source", destination: url)
                        .foregroundStyle(.primary)
                        .underline()
                } header: {
                    Text("Open source")
                } footer: {
                    SettingsFooter("Licensed under Apache 2.0. Full text: file LICENSE in the repository.")
                }
            }
            Section {
                NavigationLink(value: SettingsPage.licences) { Text("Licences") }
                    .accessibilityIdentifier("settings-licences")
            } footer: {
                SettingsFooter("Code from others in this app, with its licence.")
            }
            Section {
                Text("Fardesk talks only to your own machines, over Tailscale. Notifications pass through Apple's push service and carry nothing readable. Error reports and pairing problems stay on your machines. Nothing goes to anyone else.")
                    .font(.body)
            } header: {
                Text("Privacy")
            }
        }
        .settingsTitle("About")
    }
}

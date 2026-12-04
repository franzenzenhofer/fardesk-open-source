import FardeskModels
import FardeskStore
import SwiftUI

/// Settings > Security > Lock Fardesk: the mode row, its footer and Lock now.
struct AppLockSettingsSection: View {
    let lock: AppLockController

    private var onMac: Bool {
        #if os(macOS)
        true
        #else
        false
        #endif
    }

    var body: some View {
        Section {
            NavigationLink {
                AppLockModeList(lock: lock)
            } label: {
                LabeledContent(LockWording.settingTitle, value: lock.mode.title)
            }
            .disabled(!lock.hasPasscode && !lock.mode.isOn)
            .accessibilityIdentifier("lock-mode-row")
            if lock.mode.locksScreen {
                Button(LockWording.lockNowTitle) { lock.lockNow() }
                    .accessibilityIdentifier("lock-now")
            }
        } footer: {
            SettingsFooter(footer)
        }
    }

    private var footer: String {
        if !lock.hasPasscode { return LockWording.noPasscodeSetting }
        return LockWording.fullFooter(for: lock.biometry, onMac: onMac, mode: lock.mode)
    }
}

/// The seven modes, each with its second line; a tap chooses and goes back.
private struct AppLockModeList: View {
    let lock: AppLockController
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        List {
            ForEach(AppLockMode.allCases, id: \.self) { mode in
                Button {
                    if lock.setMode(mode) { dismiss() }
                } label: {
                    HStack {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(mode.title).font(.body)
                            if let detail = mode.detail {
                                Text(detail).font(.body).foregroundStyle(.secondary)
                            }
                        }
                        Spacer()
                        if lock.mode == mode { Image(systemName: "checkmark").accessibilityLabel("Selected") }
                    }
                }
                .foregroundStyle(.primary)
                .accessibilityIdentifier("lock-mode-\(mode.rawValue)")
            }
        }
        .navigationTitle(LockWording.settingTitle)
        #if os(iOS)
        .navigationBarTitleDisplayMode(.inline)
        #endif
    }
}

/// The one offer after the first machine is paired: Turn On picks After 1 minute.
struct FirstPairingLockPrompt: ViewModifier {
    let lock: AppLockController

    func body(content: Content) -> some View {
        content
            .alert(
                LockWording.firstPairingTitle(for: lock.biometry),
                isPresented: Binding(get: { lock.isOffering }, set: { if !$0 { lock.markOffered() } })
            ) {
                Button(LockWording.turnOn) {
                    lock.markOffered()
                    lock.setMode(AppLockMode.recommended)
                }
                Button(LockWording.notNow, role: .cancel) { lock.markOffered() }
            } message: {
                Text(LockWording.firstPairingBody)
            }
    }
}

extension View {
    func offersAppLock(_ lock: AppLockController) -> some View {
        modifier(FirstPairingLockPrompt(lock: lock))
    }
}

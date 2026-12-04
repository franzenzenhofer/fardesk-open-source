import FardeskStore
import SwiftUI

/// The whole screen while the app is locked: one title, one Unlock button, nothing from any session.
struct LockScreenView: View {
    let lock: AppLockController

    private var symbol: String {
        switch lock.biometry {
        case .faceID: "faceid"
        case .touchID: "touchid"
        case .opticID: "opticid"
        case .none: "lock.fill"
        }
    }

    var body: some View {
        VStack(spacing: 24) {
            AppLogoImage()
            Text(LockWording.lockedTitle).font(.title2.bold())
            if lock.needsTurnOffOffer || !lock.hasPasscode {
                Text(LockWording.noPasscodeUnlock)
                    .font(.body)
                    .multilineTextAlignment(.center)
                Button(LockWording.turnOffButton) { lock.turnOff() }
                    .buttonStyle(.fardeskPrimary)
                    .accessibilityIdentifier("lock-turn-off")
            } else {
                Button { Task { await lock.unlock() } } label: {
                    Label(LockWording.unlockButton, systemImage: symbol)
                }
                .buttonStyle(.fardeskPrimary)
                .accessibilityHint("Unlocks Fardesk with your device credentials")
                .accessibilityIdentifier("lock-unlock")
            }
        }
        .padding(32)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Color.fardeskBackground)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("lock-screen")
    }
}

private extension Color {
    /// The plain system background, opaque, so nothing shows through the lock screen or the cover.
    static var fardeskBackground: Color {
        #if os(iOS)
        Color(uiColor: .systemBackground)
        #else
        Color(nsColor: .windowBackgroundColor)
        #endif
    }
}

/// Replaces everything while the app is not in front in a timed mode, so the app switcher never shows a session.
struct PrivacyCover: View {
    var body: some View {
        Image("AppLogo")
            .resizable()
            .scaledToFit()
            .frame(width: 96, height: 96)
            .clipShape(.rect(cornerRadius: 96 * AppIconShape.cornerRatio, style: .continuous))
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(Color.fardeskBackground)
            .accessibilityHidden(true)
    }
}

import FardeskStore
import SwiftUI

/// The first screen of a clean install: nothing is paired, so there is nothing to log in to. Pairing is the only way
/// in (no password, no address field), and it needs Tailscale: on the iPhone and iPad the scanner for the QR code that
/// `fardeskd pair` shows, on the Mac (no camera) the pasted link. Or look around in the demo (no machine needed).
struct OnboardingView: View {
    @Environment(AppModel.self) private var model
    @Environment(DemoMode.self) private var demo
    @State private var showsPairing = false

    private var isPairing: Bool { model.phase == .loggingIn }

    var body: some View {
        #if os(iOS)
        phoneBody
        #else
        macBody
        #endif
    }

    #if os(iOS)
    /// Everything on one screen, no scrolling at the default text size: the scanner takes the space that is left. At
    /// large text sizes the same content scrolls.
    private var phoneBody: some View {
        ViewThatFits(in: .vertical) {
            phoneContent
            ScrollView { phoneContent.frame(minHeight: 560) }
        }
        .padding(.horizontal, 24)
        .padding(.vertical, 12)
        .frame(maxWidth: 420)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("onboarding")
    }

    private var phoneContent: some View {
        VStack(spacing: 12) {
            HStack(spacing: 12) {
                Image("AppLogo").resizable().scaledToFit().frame(width: 44, height: 44).clipShape(.rect(cornerRadius: 44 * AppIconShape.cornerRatio, style: .continuous)).accessibilityHidden(true)
                Text("Fardesk").font(.title.bold())
            }
            errorLine(model.loginError)
            ScanPairingPanel()
            demoButton
            PairingProblemsLink()
        }
    }
    #endif

    #if os(macOS)
    private var macBody: some View {
        VStack(spacing: 24) {
            Spacer()
            BrandHeader(subtitle: "Your Claude chats on your own machines, in one list. Pair a machine to start.")
            VStack(spacing: 12) {
                errorLine(model.loginError)
                TailscaleGate {
                    VStack(spacing: 12) {
                        Button { showsPairing = true } label: {
                            SpinnerBeside(isBusy: isPairing) {
                                Text("Pair with a link")
                            }
                            .frame(maxWidth: .infinity)
                        }
                        .buttonStyle(.fardeskPrimary)
                        .disabled(isPairing)
                        .accessibilityIdentifier("onboarding-pair")
                        Text(prompt)
                            .font(.body)
                            .foregroundStyle(.secondary)
                            .multilineTextAlignment(.center)
                    }
                }
                demoButton
                PairingProblemsLink()
                errorLine(demo.failure)
                Text("Try sample chats on pretend machines. Nothing leaves this device.")
                    .font(.body)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
            }
            Spacer()
            Spacer()
        }
        .padding(.horizontal, 24)
        .frame(maxWidth: 420)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityIdentifier("onboarding")
        .sheet(isPresented: $showsPairing) { PairingSheet() }
    }

    private var prompt: String {
        if model.isHubMode { return "Run `fardeskd pair` on the hub (\(model.hubDisplayName), \(model.hubAddress)) and paste its link." }
        return "Run `fardeskd pair` on your computer within 2 minutes and paste its link. Both devices need Tailscale. \(TailscaleRequirement.pairAnotherDeviceHint)"
    }
    #endif

    /// A failure in plain words, in the one error colour, no box.
    @ViewBuilder
    private func errorLine(_ text: String?) -> some View {
        if let text {
            Text(text).font(.body).foregroundStyle(StateColor.broken).multilineTextAlignment(.center)
        }
    }

    private var demoButton: some View {
        Button { demo.enter() } label: {
            Text("See a demo").frame(maxWidth: .infinity)
        }
        .buttonStyle(.fardeskSecondary)
        .accessibilityIdentifier("onboarding-demo")
        #if DEBUG
        // Launch argument -FardeskDemo YES: straight into the demo, for screenshots without clicking (with -FardeskOpenSession).
        .task { if UserDefaults.standard.bool(forKey: "FardeskDemo") { demo.enter() } }
        #endif
    }
}

import FardeskStore
import SwiftUI
#if canImport(UIKit)
import UIKit
#elseif canImport(AppKit)
import AppKit
#endif

/// The first row of the machine list when no machine answers: says why, and (when the Tailscale app
/// is installed) opens it, to turn it on or to switch a stuck tunnel off and on. When it shows and how long it stays is
/// decided by the model (`ConnectivityBannerClock`); a tap on its words ends the minimum time once machines answer.
struct ConnectivityBannerView: View {
    let banner: ConnectivityBanner
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL

    private static let tailscaleURL = URL(string: "tailscale://")!

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label(banner.text, systemImage: "exclamationmark.triangle")
                .contentShape(Rectangle())
                .onTapGesture { model.dismissConnectivityBanner() }
            if Self.tailscaleIsInstalled {
                // Borderless: only the button opens Tailscale, so a tap on the words stays a tap on the banner.
                Button("Open Tailscale") { openURL(Self.tailscaleURL) }
                    .buttonStyle(.borderless)
            }
        }
        .accessibilityElement(children: .contain)
    }

    private static var tailscaleIsInstalled: Bool {
        #if canImport(UIKit)
        UIApplication.shared.canOpenURL(tailscaleURL)
        #else
        NSWorkspace.shared.urlForApplication(toOpen: tailscaleURL) != nil
        #endif
    }
}

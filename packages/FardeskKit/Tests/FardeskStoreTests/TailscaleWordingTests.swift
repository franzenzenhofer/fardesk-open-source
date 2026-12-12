@testable import FardeskStore
import Foundation
import Testing

/// Issue #343: "Tailscale is off" is said by one source that names the device it runs on, never "phone" on a Mac or in
/// the command line tool.
struct TailscaleWordingTests {
    @Test(arguments: [(PairingDevice.phone, "phone"), (.mac, "Mac"), (.computer, "computer")])
    func everyPlaceSaysTheSameSentenceForTheSameDevice(device: PairingDevice, noun: String) {
        let full = TailscaleRequirement.offMessage(on: device)
        #expect(full == "Tailscale is off on this \(noun), and Fardesk needs it. Open the Tailscale app, turn it on and come back.")
        let banner = ConnectivityBanner.notOnTailscale.text(on: device)
        #expect(banner == "Tailscale is off on this \(noun).")
        let reason = OfflineReason.text(.tailscaleOffHere, machine: "Studio", lastAnswer: nil, timeZone: .gmt, now: Date(), device: device)
        #expect(reason == full, "the reason sheet and the pairing gate say the same sentence")
    }

    @Test func theAppSaysItsOwnDevice() {
        #if os(macOS)
        #expect(PairingDevice.current == .mac)
        #else
        #expect(PairingDevice.current == .phone)
        #endif
        #expect(TailscaleRequirement.offMessage == TailscaleRequirement.offMessage(on: .current))
        #expect(ConnectivityBanner.notOnTailscale.text == ConnectivityBanner.notOnTailscale.text(on: .current))
        #expect(PairingSurface.surface(on: .computer) == .pastedLink, "the command line tool pairs with the pasted link")
    }
}

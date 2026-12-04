@testable import FardeskStore
import Foundation
import Testing

/// Ticket #103: on the iPhone every way to pair is the scanner screen of onboarding, never a paste-link sheet.
struct PairingSurfaceTests {
    private func appSource(_ name: String) throws -> String {
        var root = URL(fileURLWithPath: #filePath)
        for _ in 0..<5 { root.deleteLastPathComponent() }
        return try String(contentsOf: root.appendingPathComponent("apps/Fardesk/Sources/\(name)"), encoding: .utf8)
    }

    @Test func aPhoneAlwaysGetsTheScannerAndOnlyTheMacGetsThePastedLink() {
        #expect(PairingSurface.surface(on: .phone) == .scanner)
        #expect(PairingSurface.surface(on: .mac) == .pastedLink)
        #if os(macOS)
        #expect(PairingSurface.current == .pastedLink)
        #else
        #expect(PairingSurface.current == .scanner)
        #endif
    }

    @Test func addMachineAndPairAgainOpenTheSharedPairingSheet() throws {
        #expect(try appSource("Settings/MachinesSettings.swift").contains("{ PairingSheet() }"))
        #expect(try appSource("OfflineReasonSheet.swift").contains("{ PairingSheet() }"))
    }

    /// Round 9: the phone sheet holds the onboarding scanner; the paste-link field is ONE shared view (the Mac's way in,
    /// and the phone's when it cannot scan), never a second copy.
    @Test func thePhoneSheetHoldsTheOnboardingScannerAndTheLinkFieldExistsOnce() throws {
        let sheet = try appSource("PairingSheet.swift")
        let iosBranch = try #require(sheet.range(of: "#if os(iOS)"))
        let iosCode = String(sheet[iosBranch.upperBound...]).components(separatedBy: "#else")[0]
        #expect(iosCode.contains("ScanPairingPanel("))
        #expect(sheet.components(separatedBy: "TextField(\"fardesk://pair?...\"").count == 2, "exactly one paste-link field")
        #expect(sheet.contains("private struct PastedLinkPairing"))
        #expect(try appSource("OnboardingView.swift").contains("ScanPairingPanel("), "onboarding uses the same panel")
    }

    @Test func theRePairTextsNamePairAnotherDevice() throws {
        let refused = OfflineReason(kind: .refused, machineName: "Studio", lastAnswer: nil)
        #expect(refused.text.contains("Settings > Machines > Pair another device"), Comment(rawValue: refused.text))
        #expect(TailscaleRequirement.pairAnotherDeviceHint.contains("Pair another device"))
        let settings = try appSource("Settings/MachinesSettings.swift")
        #expect(settings.contains("Button(\"Pair another device\""), "the named entry exists in Settings > Machines")
        #expect(settings.contains("TailscaleRequirement.pairAnotherDeviceHint"), "the refused-machine footer names it")
    }

    @Test func theScannerClosesTheSheetWhenAPairingSucceeds() throws {
        let panel = try appSource("ScanPairingPanel.swift")
        #expect(panel.contains("var inSheet: (() -> Void)?"))
        #expect(panel.contains("PairingOutcome.run(link: text, on: model)"))
        #expect(panel.contains("guard outcome == .paired else { return }"), "a failed pairing never closes the sheet")
        #expect(panel.contains("inSheet?()"))
    }
}

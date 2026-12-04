import CoreImage
import CoreImage.CIFilterBuiltins
import FardeskStore
import SwiftUI

/// "Pair another device": shows the pairing code of a computer (for a hub: the hub) as a large QR code on this device's own
/// screen, with the 2 minute countdown. The window is closed when the sheet closes. The link is only ever drawn, never logged.
struct PairOtherDeviceSheet: View {
    /// The machine the window opens on; nil in hub mode (the hub).
    let machineID: UUID?
    @Environment(AppModel.self) private var model
    @State private var session: PairOtherDeviceSession?
    @State private var problem: String?
    @State private var waiting: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            TailscaleGate { content }
                .doneSheetBar("Pair another device", doneID: "pair-other-done")
        }
        .task { begin() }
        .onDisappear { finish() }
        #if os(macOS)
        .frame(minWidth: 420, minHeight: 560)
        #endif
    }

    @ViewBuilder
    private var content: some View {
        VStack(spacing: 20) {
            if let session {
                PairOtherDevicePhaseView(phase: session.phase, title: model.pairOtherDeviceTitle(machineID), again: begin)
            } else if let problem {
                Text(problem).font(.body).foregroundStyle(StateColor.broken)
            } else {
                Spinner()
            }
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func begin() {
        finish()
        // Kept so that leaving the sheet while Face ID is up cancels the wait: no window opens for a sheet that is gone.
        waiting = Task {
            let confirmed = await BiometricGate.confirm(.pairDevice)
            guard !Task.isCancelled else { return }
            guard confirmed else {
                problem = "Unlock Fardesk to show a pairing code."
                return
            }
            open()
        }
    }

    private func open() {
        do {
            guard let fresh = try model.pairOtherDeviceSession(machineID) else {
                problem = "This computer cannot show a pairing code. Bring it online and update it."
                return
            }
            problem = nil
            session = fresh
            fresh.start()
        } catch {
            problem = ErrorText.detail(error)
        }
    }

    private func finish() {
        waiting?.cancel()
        waiting = nil
        guard let open = session else { return }
        session = nil
        Task { await open.stop() }
    }
}

/// One state of the window: the code and its countdown, or who paired, or why it ended.
private struct PairOtherDevicePhaseView: View {
    let phase: PairOtherDevicePhase
    let title: String
    let again: () -> Void

    var body: some View {
        switch phase {
        case .opening:
            Spinner(title: "Opening the code on \(title)...").font(.body)
        case .showing(let link, _):
            code(link)
        case .paired(let name):
            VStack(spacing: 12) {
                Label("Paired: \(name)", systemImage: "checkmark.circle.fill").font(.title2).foregroundStyle(StateColor.ok)
                Text("The new device can use \(title) now.").font(.body).foregroundStyle(.secondary)
            }
            .accessibilityIdentifier("pair-other-paired")
        case .ended(let sentence):
            VStack(spacing: 12) {
                Text(sentence).font(.body).multilineTextAlignment(.center)
                Button("Open again", action: again).buttonStyle(.borderedProminent).accessibilityIdentifier("pair-other-again")
            }
        }
    }

    private func code(_ link: String) -> some View {
        VStack(spacing: 16) {
            Text("On the new device, open Fardesk and scan this code. It works once, for 2 minutes.")
                .font(.body).multilineTextAlignment(.center)
            QRCodeImage(text: link)
                .frame(maxWidth: 320, maxHeight: 320)
                .accessibilityLabel("Pairing code for \(title)")
                .accessibilityIdentifier("pair-other-qr")
            TimelineView(.periodic(from: .now, by: 1)) { context in
                if let seconds = phase.secondsLeft(at: context.date) {
                    Text(PairOtherDevicePhase.countdownText(seconds: seconds)).font(.title2.monospacedDigit())
                }
            }
        }
    }
}

/// A QR code drawn sharp at any size: black modules on white, with the quiet border the scanners need.
private struct QRCodeImage: View {
    let text: String

    var body: some View {
        if let image = Self.render(text) {
            Image(decorative: image, scale: 1)
                .interpolation(.none)
                .resizable()
                .aspectRatio(1, contentMode: .fit)
                .padding(16)
                .background(Color.white)
        } else {
            Text("The code could not be drawn.").font(.body).foregroundStyle(StateColor.broken)
        }
    }

    private static let context = CIContext()
    private static let pixelsPerModule: CGFloat = 8

    private static func render(_ text: String) -> CGImage? {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        filter.correctionLevel = "M"
        guard let output = filter.outputImage else { return nil }
        let scaled = output.transformed(by: CGAffineTransform(scaleX: pixelsPerModule, y: pixelsPerModule))
        return context.createCGImage(scaled, from: scaled.extent)
    }
}

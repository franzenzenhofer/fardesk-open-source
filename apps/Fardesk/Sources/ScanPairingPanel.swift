#if os(iOS)
import AVFoundation
import FardeskStore
import ImageIO
import SwiftUI

/// "Scan the QR code": the live camera on the first screen, behind the Tailscale gate (no Tailscale, no scanner). What it
/// reads goes to `AppModel.pair(link:)`, the same call for a code the live scanner detected and for one read from a photo
/// (the camera button at the bottom right of the scanner). The whole panel fits above the fold: the Tailscale line, the
/// scanner (a square that takes all the remaining space) and one instruction line.
struct ScanPairingPanel: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var scenePhase
    /// Set when the panel sits in a sheet: called after a pairing succeeded, and a failure is shown here (onboarding
    /// shows the error in its own line and needs nothing).
    var inSheet: (() -> Void)?
    @State private var access: CameraAccess = .checking
    @State private var isPairing = false
    @State private var showsLinkPairing = false
    @State private var failure: String?
    /// Counts successful pairings: the success haptic fires only for a code that really paired (the scan itself has its
    /// own, lighter one).
    @State private var pairedCount = 0
    @State private var photoMessage: String?
    @State private var handle = ScannerHandle()

    var body: some View {
        TailscaleGate {
            VStack(spacing: 12) {
                scannerArea
                if isPairing {
                    SpinnerLine {
                        Text("Pairing...").font(.body.weight(.semibold))
                    }
                    .accessibilityIdentifier("scanner-pairing")
                } else if inSheet != nil, let failure {
                    Text(failure)
                        .font(.body)
                        .foregroundStyle(StateColor.broken)
                        .multilineTextAlignment(.center)
                        .accessibilityIdentifier("scanner-failure")
                } else if access.scanInstructionShown {
                    Text(TailscaleRequirement.scanInstruction)
                        .font(.body)
                        .foregroundStyle(.secondary)
                        .multilineTextAlignment(.center)
                }
            }
        }
        .sheet(isPresented: $showsLinkPairing) { PairingSheet(way: .link) }
        .haptic(Haptics.succeeded, trigger: pairedCount)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("onboarding-scan")
        // Back from Settings with a changed permission: the same panel follows it, without a second prompt.
        .onChange(of: scenePhase) { _, phase in
            if phase == .active { access = CameraPermission.refreshed(access) }
        }
        .task {
            access = await CameraPermission.resolve()
            #if DEBUG
            if let link = DebugFlags.scannedLink { scanned(link) }
            #endif
        }
    }

    /// A square as large as the space allows, centred: the preview fills it with aspect-fill and is never stretched.
    private var scannerArea: some View {
        GeometryReader { proxy in
            let side = max(0, min(proxy.size.width, proxy.size.height))
            frame(side: side)
                .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .frame(maxWidth: .infinity, minHeight: 160, idealHeight: 240, maxHeight: .infinity)
    }

    @ViewBuilder
    private func frame(side: CGFloat) -> some View {
        switch access {
        case .checking:
            Spinner().frame(width: side, height: side)
        case .allowed:
            ZStack(alignment: .bottomTrailing) {
                QRScannerView(onCode: scanned, handle: handle)
                    .clipShape(.rect(cornerRadius: 12))
                    .overlay(TargetFrame())
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(.primary, lineWidth: 2))
                photoButton.padding(10)
            }
            .overlay(alignment: .bottomLeading) { photoNote.padding(.leading, 10).padding(.bottom, 10).padding(.trailing, 76) }
            .frame(width: side, height: side)
        case .refused:
            noScanner(line: "The camera is off for Fardesk", symbol: "camera.fill") {
                PairingNextStep(
                    text: "Open Settings, tap Fardesk, and switch on Camera.", buttonTitle: "Open Settings",
                    identifier: "scanner-open-settings"
                ) { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } }
            }
            .frame(width: side)
        case .restricted:
            noScanner(line: "The camera is restricted on this device", symbol: "camera.fill") {
                PairingNextStep(
                    text: "Run `fardeskd pair` on your computer and paste its link.", buttonTitle: "Pair with a link",
                    identifier: "scanner-pair-with-link"
                ) { showsLinkPairing = true }
            }
            .frame(width: side)
        case .unsupported:
            noScanner(line: "This device cannot scan codes", symbol: "qrcode.viewfinder") {
                PairingNextStep(
                    text: "Run `fardeskd pair` on your computer and paste its link.", buttonTitle: "Pair with a link",
                    identifier: "scanner-pair-with-link"
                ) { showsLinkPairing = true }
            }
            .frame(width: side)
        }
    }

    /// No scanner: the same state line and next step as every other pairing state, no box.
    private func noScanner<Step: View>(line: String, symbol: String, @ViewBuilder step: () -> Step) -> some View {
        VStack(spacing: 12) {
            PairingStateLine(text: line, symbol: symbol, identifier: "scanner-unavailable")
            step()
        }
    }

    /// Takes a photo of what the scanner sees and reads the code from it: the way in when the live scanner does not catch it.
    private var photoButton: some View {
        Button { Task { await takePhoto() } } label: {
            Image(systemName: "camera.fill")
                .font(.title3.weight(.semibold))
                .foregroundStyle(.white)
                .frame(width: 56, height: 56)
                .background(Circle().fill(.black))
                .overlay(Circle().stroke(.white, lineWidth: 2))
        }
        .accessibilityLabel("Take a photo of the code")
        .accessibilityIdentifier("scanner-photo")
    }

    @ViewBuilder
    private var photoNote: some View {
        // A camera that did not start says so in the same place (#344): a dead preview with no word is no answer.
        if let photoMessage = photoMessage ?? handle.startFailure {
            Text(photoMessage)
                .font(.body.weight(.semibold))
                .foregroundStyle(.white)
                .padding(8)
                .background(.black, in: RoundedRectangle(cornerRadius: 8))
                .accessibilityIdentifier("scanner-photo-note")
        }
    }

    private func takePhoto() async {
        photoMessage = nil
        let photo: UIImage
        do {
            photo = try await handle.capturePhoto()
        } catch {
            photoMessage = ScannerNote.photoFailed(ErrorText.detail(error))
            return
        }
        guard let image = photo.cgImage,
              let text = QRPhotoDecoder.text(in: image, orientation: CGImagePropertyOrientation(photo.imageOrientation)) else {
            photoMessage = TailscaleRequirement.noCodeInPhoto
            return
        }
        scanned(text)
    }

    private func scanned(_ text: String) {
        guard !isPairing else { return }
        Haptics.pairingCodeScanned()
        isPairing = true
        failure = nil
        Task {
            let outcome = await PairingOutcome.run(link: text, on: model)
            isPairing = false
            failure = outcome.failure
            guard outcome == .paired else { return }
            pairedCount += 1
            inSheet?()
        }
    }
}

private extension CGImagePropertyOrientation {
    /// The orientation Vision needs for a UIImage (the two enums have different raw values).
    init(_ orientation: UIImage.Orientation) {
        switch orientation {
        case .up: self = .up
        case .upMirrored: self = .upMirrored
        case .down: self = .down
        case .downMirrored: self = .downMirrored
        case .left: self = .left
        case .leftMirrored: self = .leftMirrored
        case .right: self = .right
        case .rightMirrored: self = .rightMirrored
        @unknown default: self = .up
        }
    }
}

/// The visible square to hold the code in: white corner brackets with a black edge, readable on any picture.
private struct TargetFrame: View {
    var body: some View {
        GeometryReader { proxy in
            let side = min(proxy.size.width, proxy.size.height) * 0.7
            let origin = CGPoint(x: (proxy.size.width - side) / 2, y: (proxy.size.height - side) / 2)
            let arm = side * 0.2
            let brackets = Path { path in
                for (x, y, dx, dy) in [(0.0, 0.0, 1.0, 1.0), (side, 0, -1, 1), (0, side, 1, -1), (side, side, -1, -1)] {
                    path.move(to: CGPoint(x: origin.x + x + dx * arm, y: origin.y + y))
                    path.addLine(to: CGPoint(x: origin.x + x, y: origin.y + y))
                    path.addLine(to: CGPoint(x: origin.x + x, y: origin.y + y + dy * arm))
                }
            }
            ZStack {
                brackets.stroke(.black, style: StrokeStyle(lineWidth: 8, lineCap: .round, lineJoin: .round))
                brackets.stroke(.white, style: StrokeStyle(lineWidth: 4, lineCap: .round, lineJoin: .round))
            }
        }
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Reads the system's camera permission. What each answer means is decided in `CameraAccess` (FardeskStore).
@MainActor
enum CameraPermission {
    private static var authorization: CameraAccess.Authorization {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized: .authorized
        case .notDetermined: .notDetermined
        case .restricted: .restricted
        case .denied: .denied
        @unknown default: .denied
        }
    }

    /// Asks once, when the system has not decided yet; the answer is remembered by the system.
    static func resolve() async -> CameraAccess {
        if let decided = CameraAccess.decided(supported: QRScannerView.isSupported, authorization: authorization) { return decided }
        return await AVCaptureDevice.requestAccess(for: .video) ? .allowed : .refused
    }

    /// Reads the status only; never prompts.
    static func refreshed(_ current: CameraAccess) -> CameraAccess {
        CameraAccess.refreshed(current: current, supported: QRScannerView.isSupported, authorization: authorization)
    }
}
#endif

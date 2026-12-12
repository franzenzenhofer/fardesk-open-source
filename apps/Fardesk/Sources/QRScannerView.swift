#if os(iOS)
import FardeskStore
import Observation
import SwiftUI
import VisionKit

/// Lets the camera button reach the scanner it sits on: the live view hands itself over here, the button asks for a photo.
/// A scanner that did not start says why here (`startFailure`), for the scan panel to show (#344).
@MainActor
@Observable
final class ScannerHandle {
    @ObservationIgnored fileprivate weak var scanner: DataScannerViewController?
    /// Why the live scanner did not start; nil while it runs.
    fileprivate(set) var startFailure: String?

    /// A still photo from the running scanner. Throws when the scanner is gone or the capture failed, so the caller
    /// can tell a failed camera from a photo without a code.
    func capturePhoto() async throws -> UIImage {
        guard let scanner else { throw ScannerGone() }
        return try await scanner.capturePhoto()
    }
}

private struct ScannerGone: LocalizedError {
    var errorDescription: String? { "The scanner is not running." }
}

/// The live camera view that reads one QR code. VisionKit's `DataScannerViewController` is Apple's own scanner: it
/// brings the preview, the focus and the highlight of the code with it, so there is no capture session, preview layer
/// or orientation code of ours to keep right (the AVFoundation metadata output would need all of that). The camera
/// feed stays on the device: this view hands out the text of the code and nothing else, and stores nothing.
/// Give it a square (or any rect): the preview fills it with aspect-fill, never stretched.
struct QRScannerView: UIViewControllerRepresentable {
    /// Called on the main actor with the text of every code that comes into view.
    let onCode: @MainActor (String) -> Void
    let handle: ScannerHandle

    static var isSupported: Bool { DataScannerViewController.isSupported }

    func makeCoordinator() -> Coordinator { Coordinator(onCode: onCode) }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let scanner = DataScannerViewController(
            recognizedDataTypes: [.barcode(symbologies: [.qr])],
            qualityLevel: .balanced,
            recognizesMultipleItems: false,
            isHighFrameRateTrackingEnabled: false,
            isPinchToZoomEnabled: true,
            isGuidanceEnabled: false,
            isHighlightingEnabled: true
        )
        scanner.delegate = context.coordinator
        handle.scanner = scanner
        return scanner
    }

    func updateUIViewController(_ scanner: DataScannerViewController, context: Context) {
        context.coordinator.onCode = onCode
        handle.scanner = scanner
        guard !scanner.isScanning else { return }
        let handle = handle
        do {
            try scanner.startScanning()
            if handle.startFailure != nil { Task { handle.startFailure = nil } }
        } catch {
            // Set after this update: SwiftUI must not see state change while it updates the view.
            let message = ScannerNote.cameraDidNotStart(ErrorText.detail(error))
            Task { handle.startFailure = message }
        }
    }

    static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) {
        scanner.stopScanning()
    }

    @MainActor
    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        var onCode: @MainActor (String) -> Void

        init(onCode: @escaping @MainActor (String) -> Void) { self.onCode = onCode }

        func dataScanner(_ dataScanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
            for case .barcode(let code) in addedItems {
                if let text = code.payloadStringValue { onCode(text) }
            }
        }
    }
}
#endif

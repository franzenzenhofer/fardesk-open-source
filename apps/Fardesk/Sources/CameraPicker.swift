#if os(iOS)
import SwiftUI
import UIKit

/// The system camera. A taken photo is handed to `onPhoto` as it is (JPEG encoding happens off the main thread); cancelling just dismisses.
struct CameraPicker: UIViewControllerRepresentable {
    static var isAvailable: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

    let onPhoto: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss

    func makeUIViewController(context: Context) -> UIImagePickerController {
        let picker = UIImagePickerController()
        picker.sourceType = .camera
        picker.delegate = context.coordinator
        return picker
    }

    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

    func makeCoordinator() -> Coordinator { Coordinator(parent: self) }

    final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        private let parent: CameraPicker

        init(parent: CameraPicker) { self.parent = parent }

        func imagePickerController(
            _ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
        ) {
            if let image = info[.originalImage] as? UIImage {
                Haptics.pictureTaken()
                parent.onPhoto(image)
            }
            parent.dismiss()
        }

        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { parent.dismiss() }
    }
}

extension CameraPicker {
    nonisolated static let captureQuality: CGFloat = 0.95

    /// The taken photo as JPEG bytes, encoded off the main thread; nil when it cannot be encoded.
    static func jpegData(of photo: UIImage) async -> Data? {
        await Task.detached(priority: .userInitiated) { photo.jpegData(compressionQuality: captureQuality) }.value
    }
}

extension View {
    /// The one camera pipeline of the app (composer and chat image editor): the camera full screen, the photo as JPEG
    /// bytes (nil when it could not be encoded), then the caller's own conversion.
    func cameraCover(isPresented: Binding<Bool>, onPhoto: @escaping @MainActor (Data?) async -> Void) -> some View {
        fullScreenCover(isPresented: isPresented) {
            CameraPicker { photo in Task { await onPhoto(await CameraPicker.jpegData(of: photo)) } }
                .ignoresSafeArea()
        }
    }
}
#endif

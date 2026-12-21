import FardeskStore
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers
#if os(iOS)
import UIKit
#endif

/// The "+" button of the composer. Its menu offers Photo Library, Camera (iPhone and iPad with a camera)
/// and Files. Everything chosen is converted (pictures downscaled, files read) and handed on; the composer decides what
/// still fits when it arrives (#417), `remainingSlots` only limits what the system pickers offer. Each read-back is
/// reported into the composer's import gate with the token `beginImport` gave it: send waits for it, and a result that
/// ends after its chat was left (or the import was cancelled) is dropped instead of landing in the next draft (#548).
struct ComposerAddMenu: View {
    let remainingSlots: Int
    let onAddImages: ([ComposerImage]) -> Void
    let onAddFiles: ([ComposerFile]) -> Void
    let onError: (String) -> Void
    let beginImport: () -> AttachmentImports.Token
    let endImport: (AttachmentImports.Token) -> Bool
    @State private var picked: [PhotosPickerItem] = []
    @State private var showsLibrary = false
    @State private var showsFiles = false
    #if os(iOS)
    @State private var showsCamera = false
    #endif

    var body: some View {
        Menu {
            Button("Photo Library", systemImage: "photo.on.rectangle") { showsLibrary = true }
            #if os(iOS)
            if CameraPicker.isAvailable {
                Button("Camera", systemImage: "camera") { showsCamera = true }
            }
            #endif
            Button("Files", systemImage: "doc") { showsFiles = true }
        } label: {
            Image(systemName: "plus")
                .font(.title3.weight(.semibold))
                .frame(width: 36, height: 36)
                .background(.secondary.opacity(0.15), in: .circle)
        }
        .accessibilityLabel("Add attachment")
        .accessibilityIdentifier("add-attachment-button")
        .disabled(remainingSlots == 0)
        .photosPicker(
            isPresented: $showsLibrary, selection: $picked, maxSelectionCount: max(1, remainingSlots), matching: .images
        )
        .fileImporter(isPresented: $showsFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { result in
            importFiles(result)
        }
        #if os(iOS)
        .cameraCover(isPresented: $showsCamera) { data in
            let token = beginImport()
            guard let data, let image = await Self.convert(data) else {
                _ = endImport(token)
                if let message = ComposerImageSizing.unreadableMessage(count: 1) { onError(message) }
                return
            }
            guard endImport(token) else { return }
            onAddImages([image])
        }
        #endif
        .onChange(of: picked) { _, items in loadPhotos(items) }
    }

    private func loadPhotos(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        picked = []
        // The picker starts its asynchronous read now: send waits for it, typing stays available (#548).
        let token = beginImport()
        // The picker's selection limit is only a hint: what fits is decided when the pictures arrive (onAddImages).
        Task {
            var images: [ComposerImage] = []
            var unreadable = 0
            for item in items {
                // An iCloud original with no connection or a file that does not decode is counted and said below.
                guard let data = try? await item.loadTransferable(type: Data.self),
                    let image = await Self.convert(data)
                else {
                    unreadable += 1
                    continue
                }
                images.append(image)
            }
            // Dropped when the field left this chat or the import was cancelled: the pictures never reach the next draft.
            guard endImport(token) else { return }
            if !images.isEmpty { onAddImages(images) }
            if let message = ComposerImageSizing.unreadableMessage(count: unreadable) { onError(message) }
        }
    }

    /// Decoding, downscaling and encoding a 12 to 48 MP picture takes hundreds of milliseconds: never on the main thread.
    private nonisolated static func convert(_ data: Data) async -> ComposerImage? {
        await Task.detached(priority: .userInitiated) { ComposerImageLoader.make(from: data) }.value
    }

    private func importFiles(_ result: Result<[URL], Error>) {
        switch result {
        case .failure(let error): onError("Files could not be opened: \(error.localizedDescription)")
        case .success(let urls):
            let limit = remainingSlots
            // The picker starts its asynchronous read now: send waits for it, typing stays available (#548).
            let token = beginImport()
            Task {
                let outcome = await Task.detached(priority: .userInitiated) { ComposerFileLoader.load(urls, limit: limit) }.value
                // Dropped when the field left this chat or the import was cancelled: the files never reach the next draft.
                guard endImport(token) else { return }
                if !outcome.files.isEmpty { onAddFiles(outcome.files) }
                if !outcome.errors.isEmpty { onError(outcome.errors.joined(separator: "\n")) }
            }
        }
    }
}

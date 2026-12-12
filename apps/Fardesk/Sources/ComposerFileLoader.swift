import FardeskStore
import Foundation
import UniformTypeIdentifiers

/// Reads the files chosen in the system file picker. Each file is opened with security-scoped access
/// and read whole; an empty file, one over 20 MB or an unreadable one is reported by name, never dropped silently.
enum ComposerFileLoader {
    struct Outcome {
        var files: [ComposerFile] = []
        var errors: [String] = []
    }

    static func load(_ urls: [URL], limit: Int) -> Outcome {
        var outcome = Outcome()
        // `limit` is the room when the import began, so files that cannot fit are not read; the composer decides again
        // when they arrive (#417).
        for (index, url) in urls.enumerated() {
            guard outcome.files.count < limit else {
                if let line = ComposerFileRules.droppedMessage(count: urls.count - index, noun: "file") { outcome.errors.append(line) }
                break
            }
            switch read(url) {
            case .success(let file): outcome.files.append(file)
            case .failure(let error): outcome.errors.append(error.message)
            }
        }
        return outcome
    }

    struct LoadError: Error { let message: String }

    private static func read(_ url: URL) -> Result<ComposerFile, LoadError> {
        let name = url.lastPathComponent
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let values = try? url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey])
        // Too large by its size on disk is refused before a byte is read; empty is decided on the bytes read below.
        if let size = values?.fileSize, ComposerFileRules.check(byteCount: size) == .tooLarge {
            return .failure(LoadError(message: ComposerFileRules.tooLargeMessage(name: name, byteCount: size)))
        }
        guard let data = try? Data(contentsOf: url) else {
            return .failure(LoadError(message: "\(name) could not be read."))
        }
        if let refused = ComposerFileRules.rejection(name: name, byteCount: data.count) {
            return .failure(LoadError(message: refused))
        }
        let type = values?.contentType ?? UTType(filenameExtension: url.pathExtension)
        let mediaType = ComposerFileRules.mediaType(preferred: type?.preferredMIMEType)
        return .success(ComposerFile(data: data, name: name, mediaType: mediaType))
    }
}

import FardeskModels
import FardeskStore
import Foundation

/// A file to send with `fardesk reply --attach`; the media type comes from the extension. `preflight` checks the file
/// without reading it (type, existence, size on disk through `ComposerFileRules`); `payload` reads it, bounded, right
/// before its upload, so only one file is in memory at a time and none is read past the limit.
struct AttachmentFile: Sendable {
    let url: URL
    /// The path as given on the command line, for messages.
    let path: String
    let name: String
    let mediaType: String

    static func preflight(_ path: String) throws -> AttachmentFile {
        let url = URL(filePath: path)
        guard let mediaType = AttachmentMediaType.forExtension(url.pathExtension) else {
            let supported = AttachmentMediaType.supportedExtensions.joined(separator: " ")
            throw CLIError.usage("--attach \(path): unsupported file type (supported: \(supported))")
        }
        let values: URLResourceValues
        do {
            values = try url.resourceValues(forKeys: [.isDirectoryKey, .fileSizeKey])
        } catch {
            // Missing or not reachable: the system's words say which.
            throw CLIError.failed("Cannot read \(path): \(error.localizedDescription)")
        }
        if values.isDirectory == true { throw CLIError.failed("Cannot read \(path): it is a folder") }
        let file = AttachmentFile(url: url, path: path, name: url.lastPathComponent, mediaType: mediaType)
        // A size the system does not tell (a device, a pipe) is decided by `payload` on the bytes read.
        if let size = values.fileSize { try file.refuse(ComposerFileRules.rejection(name: file.name, byteCount: size)) }
        return file
    }

    /// The bytes, at most the limit plus one: a file that grew since `preflight`, or one without a size, is refused by
    /// name instead of being read whole.
    func payload() throws -> Data {
        let data: Data
        do {
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() } // A read-only handle: closing it loses nothing.
            data = try handle.read(upToCount: ComposerFileRules.maxBytes + 1) ?? Data()
        } catch {
            throw CLIError.failed("Cannot read \(path): \(error.localizedDescription)")
        }
        // Cut off at the limit plus one byte: its real size is not known, only that it is over.
        if ComposerFileRules.check(byteCount: data.count) == .tooLarge { try refuse(ComposerFileRules.overLimitMessage(name: name)) }
        try refuse(ComposerFileRules.rejection(name: name, byteCount: data.count))
        return data
    }

    private func refuse(_ reason: String?) throws {
        if let reason { throw CLIError.failed("--attach \(path): \(reason)") }
    }
}

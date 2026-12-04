import FardeskStore
import Foundation
import SwiftUI

extension AttachmentPictures {
    /// The app's one cache of message pictures: the Caches folder keeps downscaled JPEGs between app starts. The
    /// picture flags of the flow tour start with an empty folder of their own, so a picture is really fetched.
    static let shared = AttachmentPictures(folder: DebugFlags.slowPictures || DebugFlags.failPictures ? freshFolder : cacheFolder)

    private static let cacheFolder = URL.cachesDirectory.appending(path: "AttachmentImages", directoryHint: .isDirectory)
    private static var freshFolder: URL { URL.temporaryDirectory.appending(path: "AttachmentImages-\(UUID().uuidString)", directoryHint: .isDirectory) }
}

/// Where a thumbnail's bytes come from: the machine that stored the file, or the message still on this device.
enum AttachmentImageSource {
    case stored(SessionRef, path: String)
    case local(OutgoingAttachment, key: String)

    var key: String {
        switch self {
        case .stored(let ref, let path): AttachmentPictures.storedKey(machineID: ref.machineID, sessionID: ref.sessionID, path: path)
        case .local(_, let key): SentPictureKey.cacheKey(key)
        }
    }

    /// The picture: a stored one through the shared cache (memory, disk, one fetch), a local one decoded from its bytes.
    @MainActor func image(model: AppModel, pictures: AttachmentPictures = .shared) async throws -> CGImage {
        switch self {
        case .stored(let ref, let path):
            return try await pictures.load(key) { try await model.attachmentData(in: ref, path: path) }
        case .local(let attachment, _):
            let data: Data
            switch attachment.source {
            case .data(let bytes): data = bytes
            case .file(let url): data = try await Task.detached { try Data(contentsOf: url) }.value
            }
            guard let image = await Task.detached(operation: { AttachmentPictures.decode(data) }).value else {
                throw AttachmentPictureError.undecodable
            }
            pictures.remember(image, for: key)
            return image
        }
    }
}

extension EnvironmentValues {
    /// The session whose feed is on screen: thumbnails in its messages fetch their files from its machine, and Info on a
    /// message reads its details from that chat.
    @Entry var attachmentSession: SessionRef?
}

import Foundation

extension AppModel {
    /// Sends every picture this device uploads to `pictures` under the key of its stored copy, so the chat row
    /// that arrives a moment later draws it from the cache instead of fetching it back from the machine.
    public func keepSentPictures(in pictures: AttachmentPictures) {
        onAttachmentStored = { [weak self] sessionID, path, data in
            guard let machineID = self?.state.machines.first(where: { machine in machine.sessions.contains { $0.id == sessionID } })?.id else { return }
            let key = AttachmentPictures.storedKey(machineID: machineID, sessionID: sessionID, path: path)
            Task.detached(priority: .utility) { pictures.keep(data, for: key) }
        }
    }

    /// The bytes of a picture or file the session's machine stored for a message, through the same
    /// authenticated path as every other call to that machine (also via the hub).
    public func attachmentData(in ref: SessionRef, path: String) async throws -> Data {
        try await service(forMachine: ref.machineID).attachment(sessionID: ref.sessionID, path: path)
    }
}

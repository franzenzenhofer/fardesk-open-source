import Foundation

/// A finished voice recording: the temp file and its bytes, read once when the recording ends so the tap on Send
/// never waits for the disk.
struct RecordedAudio: Sendable {
    let url: URL
    let data: Data

    /// Reads the file off the main actor.
    static func read(_ url: URL) async throws -> RecordedAudio {
        let data = try await Task.detached(priority: .userInitiated) { try Data(contentsOf: url) }.value
        return RecordedAudio(url: url, data: data)
    }
}

/// What the field held at the tap on Send, kept so a refused send can put it all back.
struct SentContents {
    let text: String
    let images: [ComposerImage]
    let files: [ComposerFile]
    let audio: RecordedAudio?
}

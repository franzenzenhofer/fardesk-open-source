import FardeskStore
import Foundation
import os

/// A finished recording's file becomes a `VoiceClip` (#413, #415): read once, off the main actor, when the recording ends,
/// and its temporary file removed right after, so a recording lives in the composer and its draft, never as a file left
/// in the temporary folder. An empty or too large recording is refused with the size policy's words.
enum RecordedAudio {
    private static let log = Logger(subsystem: AppIdentity.bundleID, category: "voice")

    struct Read: Sendable {
        let clip: VoiceClip?
        /// Why the recording cannot be sent, for the line under the field; nil when it can.
        let problem: String?
    }

    static func read(_ url: URL?) async -> Read {
        guard let url else { return Read(clip: nil, problem: nil) }
        return await Task.detached(priority: .userInitiated) { take(url) }.value
    }

    private static func take(_ url: URL) -> Read {
        defer { removeTemporary(url) }
        do {
            let data = try Data(contentsOf: url)
            if let refused = VoiceClipCheck.refusal(byteCount: data.count) { return Read(clip: nil, problem: refused) }
            return Read(clip: VoiceClip(name: url.lastPathComponent, data: data), problem: nil)
        } catch {
            return Read(clip: nil, problem: "The voice recording could not be read: \(ErrorText.detail(error))")
        }
    }

    /// A recording that is not kept (cancelled, superseded, its chat gone) leaves no file behind.
    static func removeTemporary(_ url: URL) {
        do {
            try FileManager.default.removeItem(at: url)
        } catch CocoaError.fileNoSuchFile {
            return
        } catch {
            log.error("could not remove a voice recording's temporary file: \(error.localizedDescription, privacy: .public)")
        }
    }
}

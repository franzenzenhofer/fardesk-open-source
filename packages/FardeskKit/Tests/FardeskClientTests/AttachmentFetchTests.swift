@testable import FardeskClient
import FardeskModels
import FardeskTestDaemon
import Foundation
import Synchronization
import Testing

struct AttachmentFetchTests {
    @Test func fetchesTheStoredBytesByPathAndRefusesAnyOtherPath() async throws {
        try await TestDaemon.with { daemon in
            let api = apiFor(daemon)
            let bytes = Data([0x89, 0x50, 0x4E, 0x47, 0x00, 0xFF, 0xFE, 0x80])
            let sessionID = SeedSession.editsSessionID
            let stored = try await api.uploadAttachment(sessionID: sessionID, data: bytes, mediaType: "image/png", filename: "shot.png")
            #expect(try await api.attachment(sessionID: sessionID, path: stored.path) == bytes)
            let error = try await #require(throws: FardeskAPIError.self) {
                _ = try await api.attachment(sessionID: sessionID, path: "/etc/hosts")
            }
            #expect(error.code == .notFound)
        }
    }

    /// The progress of an upload is URLSession's own count of the bytes it sent: it ends at the size of the file.
    @Test func anUploadReportsTheBytesSentUpToTheWholeFile() async throws {
        try await TestDaemon.with { daemon in
            let bytes = Data(repeating: 7, count: 3_000_000)
            let counts = Counts()
            let stored = try await apiFor(daemon).uploadAttachment(
                sessionID: SeedSession.editsSessionID, data: bytes, mediaType: "image/png", filename: "big.png"
            ) { sent in counts.add(sent) }
            #expect(stored.bytes == bytes.count)
            let seen = counts.all
            #expect(!seen.isEmpty && seen.last == Int64(bytes.count))
            #expect(seen == seen.sorted(), "the count only grows")
        }
    }
}

/// The counts a progress closure heard, from whatever thread URLSession calls it on.
private final class Counts: Sendable {
    private let values = Mutex<[Int64]>([])
    func add(_ value: Int64) { values.withLock { $0.append(value) } }
    var all: [Int64] { values.withLock { $0 } }
}

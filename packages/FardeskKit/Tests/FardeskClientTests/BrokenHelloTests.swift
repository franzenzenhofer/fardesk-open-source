import FardeskClient
import FardeskModels
import FardeskTestDaemon
import Foundation
import Testing

/// Issue #345: the hello carries the machine and its sessions; one the app cannot read ends the connection with a
/// decoding error (the app backs off and says so), instead of being skipped while the machine stays "connecting".
struct BrokenHelloTests {
    private static let brokenHello = #"{"type":"hello","machine":{"name":1},"sessions":[]}"#
    private static let ping = #"{"type":"ping","ts":"2026-12-10T08:00:00.000Z"}"#

    private struct NoEnd: Error {}

    @Test func aHelloThatCannotBeReadEndsTheStreamWithADecodingError() async throws {
        let server = try LocalWebSocketServer(frames: [Self.brokenHello, Self.ping])
        try await server.start()
        defer { server.stop() }
        let api = FardeskAPI(baseURL: try #require(URL(string: "http://127.0.0.1:\(server.port)")), token: "t", timeout: 5)
        let stream = EventStream(api: api).events()
        let ended: Result<[StreamEvent], any Error> = await withTaskGroup(of: Result<[StreamEvent], any Error>.self) { group in
            group.addTask {
                var seen: [StreamEvent] = []
                do {
                    for try await event in stream { seen.append(event) }
                    return .success(seen)
                } catch {
                    return .failure(error)
                }
            }
            group.addTask {
                try? await Task.sleep(for: .seconds(10))
                return .failure(NoEnd())
            }
            let first = await group.next() ?? .failure(NoEnd())
            group.cancelAll()
            return first
        }
        guard case .failure(let error) = ended, case .decoding? = error as? FardeskAPIError else {
            Issue.record("expected the stream to end with a decoding error, got \(ended)")
            return
        }
    }
}

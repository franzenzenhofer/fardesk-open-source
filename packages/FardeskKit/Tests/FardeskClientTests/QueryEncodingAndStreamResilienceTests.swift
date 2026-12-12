@testable import FardeskClient
import FardeskModels
import Foundation
import Synchronization
import Testing

/// query encoding (M26), a bad frame and the backoff (M36), the stream's address check (L27).
struct QueryEncodingAndStreamResilienceTests {
    private let api = FardeskAPI(baseURL: URL(string: "http://100.64.0.2:7777")!, token: "t")

    @Test func aQueryValueWithPlusSpaceAmpersandAndEqualsArrivesWhole() throws {
        let path = "/dev/c++-tools/a b&c=d.txt"
        let request = try api.urlRequest(for: APIRequest(
            method: .get, segments: ["v1", "sessions", "s1", "attachment"], query: [URLQueryItem(name: "path", value: path)]
        ))
        let url = try #require(request.url)
        #expect(url.absoluteString == "http://100.64.0.2:7777/v1/sessions/s1/attachment?path=%2Fdev%2Fc%2B%2B-tools%2Fa%20b%26c%3Dd.txt")
        #expect(!url.absoluteString.contains("+"), "a plus would be read as a space by the daemon's router")
    }

    @Test func aRequestWithoutQueryHasNoQuestionMark() throws {
        let request = try api.urlRequest(for: APIRequest(method: .get, segments: ["v1", "machine"]))
        #expect(request.url?.absoluteString == "http://100.64.0.2:7777/v1/machine")
    }

    @Test func oneFrameThatCannotBeDecodedIsSkippedAndReported() throws {
        let reasons = Mutex<[String]>([])
        let stream = EventStream(api: api) { reason in reasons.withLock { $0.append(reason) } }
        #expect(try stream.decodeOrSkip(.string("not json")) == nil)
        #expect(try stream.decodeOrSkip(.string(#"{"type":"session"}"#)) == nil, "a session without its summary cannot be read")
        #expect(reasons.withLock { $0.count } == 2)
        #expect(try stream.decodeOrSkip(.string(#"{"type":"from-the-future"}"#)) == StreamEvent.unknown, "an unknown type is still tolerated")
        #expect(reasons.withLock { $0.count } == 2)
    }

    /// The hello carries the whole state: skipping it would leave the machine "connecting" for good (#345).
    @Test func aHelloThatCannotBeDecodedIsNotSkipped() throws {
        let reasons = Mutex<[String]>([])
        let stream = EventStream(api: api) { reason in reasons.withLock { $0.append(reason) } }
        let error = try #require(throws: FardeskAPIError.self) { _ = try stream.decodeOrSkip(.string(#"{"type":"hello"}"#)) }
        guard case .decoding = error else {
            Issue.record("expected a decoding error, got \(error)")
            return
        }
        #expect(reasons.withLock { $0.isEmpty })
    }

    @Test func theBackoffStartsOverOnlyAfterAConnectionStayedUp() {
        let policy = BackoffPolicy(initial: 1, maximum: 30, jitter: 0, stableAfter: 10)
        #expect(ReconnectingStream.nextAttempt(4, stayedUp: nil, policy: policy) == 4, "no hello: keep backing off")
        #expect(ReconnectingStream.nextAttempt(4, stayedUp: 0.2, policy: policy) == 4, "a hello that dropped at once: keep backing off")
        #expect(ReconnectingStream.nextAttempt(4, stayedUp: 10, policy: policy) == 0)
        #expect(ReconnectingStream.nextAttempt(4, stayedUp: 3_600, policy: policy) == 0)
        #expect(BackoffPolicy.standard.stableAfter == BackoffPolicy.defaultStableAfter)
    }

    @Test func anAddressOutsideTheTailnetNeverReachesTheSocketAndIsNotRetried() async throws {
        let outside = FardeskAPI(baseURL: URL(string: "http://192.168.1.5:7777")!, token: "t")
        let error = try await #require(throws: FardeskAPIError.self) {
            for try await _ in EventStream(api: outside).events() {}
        }
        guard case .insecureAddress = error else {
            Issue.record("expected insecureAddress, got \(error)")
            return
        }
        #expect(ReconnectingStream.isFinal(error))
    }
}

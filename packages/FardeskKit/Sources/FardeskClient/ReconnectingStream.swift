import FardeskModels
import Foundation

/// What a `ReconnectingStream` reports: the connection state and the events themselves.
public enum StreamUpdate: Sendable, Equatable {
    case connecting
    case connected
    /// The connection dropped; the next attempt starts after `retryIn` seconds.
    case disconnected(retryIn: TimeInterval)
    case event(StreamEvent)
}

/// Keeps a machine's event stream alive: reconnects with exponential backoff, resets the backoff
/// only after a connection that said `hello` stayed up for `BackoffPolicy.stableAfter`, and ends with the error when the token is refused (retrying cannot help).
public struct ReconnectingStream: Sendable {
    public typealias Connect = @Sendable () -> AsyncThrowingStream<StreamEvent, Error>

    private let connect: Connect
    private let policy: BackoffPolicy

    public init(policy: BackoffPolicy = .standard, connect: @escaping Connect) {
        self.policy = policy
        self.connect = connect
    }

    public init(api: FardeskAPI, policy: BackoffPolicy = .standard, onSkippedFrame: @escaping SkippedFrameReport = EventStream.logSkippedFrame) {
        self.init(policy: policy) { EventStream(api: api, onSkippedFrame: onSkippedFrame).events() }
    }

    /// Error codes after which reconnecting is pointless (and an address outside the tailnet, which never becomes
    /// reachable by waiting).
    static func isFinal(_ error: any Error) -> Bool {
        if case .insecureAddress? = error as? FardeskAPIError { return true }
        guard let code = (error as? FardeskAPIError)?.code else { return false }
        return code == .tokenRevoked || code == .unauthorized || code == .deviceMoved || code == .masterTokenWrongNode
    }

    /// The backoff attempt after a connection ended: back to the first step only when the connection said hello and
    /// then stayed up for `policy.stableAfter`; a connection that opens and drops at once keeps backing off.
    static func nextAttempt(_ attempt: Int, stayedUp: TimeInterval?, policy: BackoffPolicy) -> Int {
        guard let stayedUp, stayedUp >= policy.stableAfter else { return attempt }
        return 0
    }

    public func updates() -> AsyncThrowingStream<StreamUpdate, Error> {
        AsyncThrowingStream { continuation in
            let runner = Task { await run(continuation) }
            continuation.onTermination = { _ in runner.cancel() }
        }
    }

    private static func seconds(_ duration: Duration) -> TimeInterval {
        Double(duration.components.seconds) + Double(duration.components.attoseconds) / 1e18
    }

    private func run(_ continuation: AsyncThrowingStream<StreamUpdate, Error>.Continuation) async {
        var attempt = 0
        let clock = ContinuousClock()
        while !Task.isCancelled {
            continuation.yield(.connecting)
            var helloAt: ContinuousClock.Instant?
            do {
                for try await event in connect() {
                    if case .hello = event {
                        helloAt = helloAt ?? clock.now
                        continuation.yield(.connected)
                    }
                    continuation.yield(.event(event))
                }
            } catch {
                guard !Self.isFinal(error) else { return continuation.finish(throwing: error) }
            }
            attempt = Self.nextAttempt(attempt, stayedUp: helloAt.map { Self.seconds($0.duration(to: clock.now)) }, policy: policy)
            let wait = policy.delay(attempt: attempt)
            attempt += 1
            continuation.yield(.disconnected(retryIn: wait))
            try? await Task.sleep(for: .seconds(wait))
        }
        continuation.finish()
    }
}

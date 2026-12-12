import FardeskClient
import FardeskModels
import Foundation
import Testing

/// Issue #349: a relay call that is cancelled (the user left the screen) is a cancellation, never "the relay could not
/// be reached".
struct RelayAPITests {
    @Test func aCancelledRegisterThrowsACancellation() async throws {
        // `.invalid` never resolves (RFC 6761): nothing leaves this computer.
        let relay = try RelayAPI(baseURL: try #require(URL(string: "https://relay.invalid")))
        let call = Task {
            while !Task.isCancelled { await Task.yield() }
            return try await relay.register(apnsToken: "token", environment: .sandbox)
        }
        call.cancel()
        let error = try await #require(throws: (any Error).self) { try await call.value }
        let isCancellation = error is CancellationError || (error as? URLError)?.code == .cancelled
        #expect(isCancellation, "got \(error)")
    }
}

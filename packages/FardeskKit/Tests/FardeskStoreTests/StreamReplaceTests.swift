import FardeskClient
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// SAM-14: what a stream had already received when it was closed or replaced is never applied: the stream that took its
/// place speaks for the machine.
@MainActor
struct StreamReplaceTests {
    @Test func aClosedStreamAppliesNothingItHadReceived() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                model.openStream(for: endpoint)
                // The new stream's loop starts and waits for its first update.
                await Task.yield()
                // The main actor is held while the machine says hello: the updates wait in the stream's buffer.
                Self.holdThread(seconds: 1)
                model.closeStream(of: endpoint.id)
                let before = model.machineGenerations[endpoint.id]
                try await Task.sleep(for: .milliseconds(300))
                #expect(model.machineGenerations[endpoint.id] == before, "the hello of the closed stream was not applied")
            }
        }
    }

    /// Blocks the calling thread (here the main actor's), so no queued main-actor work runs meanwhile.
    private nonisolated static func holdThread(seconds: TimeInterval) {
        Thread.sleep(forTimeInterval: seconds)
    }
}

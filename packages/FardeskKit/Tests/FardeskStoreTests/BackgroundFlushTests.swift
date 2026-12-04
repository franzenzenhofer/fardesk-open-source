import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Synchronization
import Testing

/// Going to the background must not make the main thread wait for the disk.
struct BackgroundFlushTests {
    @Test func flushInBackgroundReturnsAtOnceWhileTheWriterIsBusyAndTheFilesFollow() async throws {
        let sandbox = try StoreSandbox()
        let writer = CacheWriter(cache: sandbox.cache, machinesFile: sandbox.machinesFile, delay: 30)
        let busy = Mutex(false)
        let holdTime: TimeInterval = 0.6
        // The writer queue is kept busy by a slow job, as it is while a big feed is being written.
        Task.detached {
            try? writer.wipe {
                busy.withLock { $0 = true }
                Thread.sleep(forTimeInterval: holdTime)
            }
        }
        #expect(try await waitUntil { busy.withLock { $0 } })
        let id = UUID()
        writer.save(MachineSnapshot(machineID: id, machine: nil, sessions: [], lastSeen: Date(timeIntervalSince1970: 5)))
        let began = ContinuousClock.now
        writer.flushInBackground()
        let waited = began.duration(to: .now)
        print("FLUSH-MEASURE flushInBackground returned after \(waited) while the writer was busy for \(holdTime) s")
        #expect(waited < .milliseconds(150), "the caller does not wait for the writer")
        #expect(try await waitUntil { sandbox.cache.load(machineID: id) != nil }, "the write still happens")
    }
}

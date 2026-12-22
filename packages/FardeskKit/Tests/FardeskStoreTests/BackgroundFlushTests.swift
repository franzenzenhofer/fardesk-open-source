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

/// Switching apps does not wait for the telemetry file (#461).
@MainActor
struct BackgroundTelemetryTests {
    @Test func stopReturnsWhileTheTelemetryWriterIsBusyAndTheBackgroundWritePutsTheRecordsOnDisk() async throws {
        try await StoreSandbox.with { sandbox in
            let (model, _) = try await sandbox.startedModelWithDeadMachines(["Studio"])
            let queue = model.configuration.telemetry
            for number in 0..<TelemetryQueue.capacity {
                model.recordEvent("test", "record \(number) " + String(repeating: "x", count: 200))
            }
            let release = holdQueue(queue.writer)
            let began = ContinuousClock.now
            model.stop()
            let waited = began.duration(to: .now)
            print("MEASURE background transition: stop() returned after \(waited) with \(queue.pending.count) records and the writer held for up to 2 s")
            #expect(waited < .milliseconds(500), "the main thread does not wait for the telemetry writer")
            model.recordEvent("test", "after a quick return")
            release()
            let cost = ContinuousClock().measure { for _ in 0..<10 { queue.flushToDisk() } }
            print("MEASURE telemetry write that stop() used to wait for: \(cost / 10) each, 10 samples")
            let write = model.backgroundWrites()
            await Task.detached { write() }.value
            let stored = TelemetryQueue(file: sandbox.telemetryFile).pending
            #expect(stored.map(\.id) == queue.pending.map(\.id), "every unsent record is on disk")
            #expect(stored.last?.message == "after a quick return", "a newer record is kept")
            queue.remove(ids: Set(stored.map(\.id)))
            await Task.detached { write() }.value
            #expect(TelemetryQueue(file: sandbox.telemetryFile).isEmpty, "retired records stay removed")
        }
    }
}

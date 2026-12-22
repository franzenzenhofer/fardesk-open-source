import Darwin
import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import FardeskTestDaemon
import Foundation
import Testing

/// Chats that only the live stream touched do not stay in memory without bound (#460).
@MainActor
struct FeedStreamRetentionTests {
    private static let streamed = FeedStore.streamedChatLimit
    private static let sessions = 200
    private static let limit = FeedStore.recentChatLimit + 1 + streamed

    private static func ref(_ name: String, on machineID: UUID) -> SessionRef { SessionRef(machineID: machineID, sessionID: name) }

    private static func row(_ id: String, at seconds: Double) throws -> Activity {
        let text = id + String(repeating: " words of a long answer", count: 100)
        return try Fixtures.userRow(text, id: id, at: Date(timeIntervalSince1970: 1_800_000_000 + seconds))
    }

    private static func footprintKB() -> UInt64 {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let status = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        return status == KERN_SUCCESS ? info.phys_footprint / 1_000 : 0
    }

    private func stream(_ rows: Range<Int>, into model: AppModel, on machineID: UUID) throws {
        for number in 0..<Self.sessions {
            for index in rows {
                model.applyActivity(try Self.row("off-\(number)-\(index)", at: Double(index)), sessionID: "off-\(number)", from: machineID)
            }
        }
    }

    @Test func twoHundredStreamedChatsStayWithinTheLimitAndAnEvictedOneComesBackWhole() async throws {
        try await TestDaemon.with { daemon in
            try await StoreSandbox.with { sandbox in
                let (model, endpoint) = try await readyModel(daemon, sandbox)
                let visible = Self.ref("visible", on: endpoint.id)
                await model.openSession(visible)
                model.applyActivity(try Self.row("visible-row", at: 0), sessionID: visible.sessionID, from: endpoint.id)
                model.feeds.box(for: visible).isOnScreen = true
                let first = Self.ref("off-0", on: endpoint.id)
                let pending = model.outbox.add(OutgoingMessage(text: "not yet sent"), to: first, kind: .reply, at: Date())
                model.outbox.set(pending, .failed("no route"))
                let before = Self.footprintKB()

                try stream(0..<20, into: model, on: endpoint.id)
                try stream(20..<21, into: model, on: endpoint.id)

                model.flushFeeds()
                model.cacheWriter.flush()
                let held = (0..<Self.sessions).reduce(0) { $0 + model.feeds.feed(for: Self.ref("off-\($1)", on: endpoint.id)).activities.count }
                print("MEASURE streamed chats: \(model.feeds.boxCount) feeds and \(held) rows of \(Self.sessions * 21) in memory, footprint grew by \(Int64(Self.footprintKB()) - Int64(before)) KB")
                #expect(model.feeds.boxCount <= Self.limit, "kept \(model.feeds.boxCount) feeds")
                #expect(model.feeds.feed(for: visible).activities.map(\.id) == ["visible-row"], "the chat on screen keeps its rows")

                await model.openSession(first)
                let ids = model.feeds.feed(for: first).activities.map(\.id)
                #expect(ids == (0..<21).map { "off-0-\($0)" }, "every row once: \(ids)")
                #expect(model.outbox.pending(for: first).map(\.id) == [pending])
                model.stop()
            }
        }
    }

    @Test func aStreamedChatWithAnOpenRequestOutlivesThoseWithout() throws {
        let store = FeedStore()
        let machine = UUID()
        let asking = Self.ref("asking", on: machine)
        store.upsert(try Fixtures.activity("permissionPending"), for: asking)
        for number in 0..<20 {
            store.upsert(try Self.row("r\(number)", at: Double(number)), for: Self.ref("s\(number)", on: machine))
            store.evict(store.streamedEvictionCandidates())
        }
        #expect(store.boxCount == Self.streamed)
        #expect(!store.feed(for: asking).pendingRequests.isEmpty, "the chat that waits for the owner stays")
    }
}

import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Foundation
import Testing

struct OlderChatsTests {
    private func session(_ id: String, title: String = "Title", cwd: String = "/work/app", summary: String = "", hoursAgo: Double = 1, extra: [String: any Sendable] = [:]) throws -> SessionSummary {
        let stamp = Date.ISO8601FormatStyle(includingFractionalSeconds: true).format(Date(timeIntervalSince1970: 1_800_000_000 - hoursAgo * 3600))
        let fields: [String: any Sendable] = ["id": id, "title": title, "cwd": cwd, "summary": summary, "updatedAt": stamp, "status": "ended"]
        return try Fixtures.session("working", overriding: fields.merging(extra) { $1 })
    }

    @Test func olderAreTheSessionsTheMainListDoesNotShowNewestFirst() throws {
        let listed = [try session("a"), try session("b")]
        let all = [try session("old1", hoursAgo: 500), try session("a"), try session("old2", hoursAgo: 100), try session("b")]
        #expect(OlderChats.older(all: all, listed: listed).map(\.id) == ["old2", "old1"])
        #expect(OlderChats.older(all: [], listed: listed).isEmpty)
    }

    @Test func aPinnedChatThatReturnedToTheMainListLeavesTheOlderOnes() throws {
        let pinned = try session("p", extra: ["label": ["name": NSNull(), "color": NSNull(), "pinned": true] as [String: any Sendable]])
        #expect(OlderChats.older(all: [pinned, try session("x")], listed: [pinned]).map(\.id) == ["x"])
    }
}

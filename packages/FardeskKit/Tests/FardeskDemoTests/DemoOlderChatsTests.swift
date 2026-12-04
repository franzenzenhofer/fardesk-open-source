import FardeskClient
import FardeskDemo
import FardeskModels
import Foundation
import Testing

/// `-FardeskOlderChats`: extra stopped chats on Studio, so the Older chats screen of the demo has chats to search.
struct DemoOlderChatsTests {
    private func studio(_ world: DemoWorld) async throws -> [SessionSummary] {
        let machine = try #require(world.machines.first { $0.name == "Studio" })
        return try await world.service(for: machine.id).allSessions()
    }

    @Test func extraStoppedChatsAreAddedOnlyWhenAsked() async throws {
        let now = Date()
        let plain = try await studio(try DemoWorld(replyDelay: .milliseconds(20), clock: { now }))
        let world = try DemoWorld(replyDelay: .milliseconds(20), olderChats: 12, clock: { now })
        let more = try await studio(world)
        #expect(more.count == plain.count + 12)
        let added = more.filter { !plain.map(\.id).contains($0.id) }
        #expect(Set(added.map(\.id)).count == 12 && added.allSatisfy { $0.status == .ended })
        #expect(added.filter { $0.title.localizedCaseInsensitiveContains("widget") }.count == 1, "one word, one chat")
        let oldest = try #require(added.map(\.updatedAt).min())
        #expect(now.timeIntervalSince(oldest) > 30 * 86_400, "some stopped more than a month ago")
    }
}

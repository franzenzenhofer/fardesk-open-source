import FardeskModels
import Foundation

/// Stopped chats for the Older chats tests (Debug launch argument `-FardeskOlderChats <count>`): the shipped demo has
/// too few stopped chats for the list to move any into Older chats. They are copies of the demo's stopped Studio chat
/// with their own title, folder and time; the list keeps the newest ones, the rest are in Older chats.
enum DemoOlderChats {
    static let templatePrefix = "3333"
    /// Each title has one word no other demo chat has, so a search can find exactly one of them.
    static let titles = [
        "Barcode scanner prototype", "Dark mode for settings", "Cache the avatar images", "Offline sync queue",
        "Crash on rotate", "Localise the onboarding", "Shrink the app bundle", "Calendar export",
        "Haptic feedback pass", "Keyboard shortcuts on iPad", "Widget refresh budget", "Accessibility labels audit",
    ]
    /// The first chat stopped this long ago; each next one three days earlier, so the last ones stopped over a month ago.
    static let firstAgo: TimeInterval = 2 * 86_400
    static let step: TimeInterval = 3 * 86_400

    static func id(_ index: Int) -> String { String(format: "0dd%05d-0000-4000-8000-%012d", index, index) }

    static func records(count: Int, from template: DemoFixture.SessionRecord, now: Date) throws -> [DemoFixture.SessionRecord] {
        try (0..<max(count, 0)).map { index in
            let title = titles[index % titles.count] + (index < titles.count ? "" : " \(index / titles.count + 1)")
            let when = DemoJSON.iso(now.addingTimeInterval(-(firstAgo + step * Double(index))))
            let folder = "/Users/dev/code/" + title.lowercased().split(separator: " ").prefix(2).joined(separator: "-")
            let summary = try DemoJSON.patched(template.summary, [
                "id": id(index), "title": title, "cwd": folder, "summary": "Stopped after the review of \(title.lowercased()).",
                "startedAt": when, "updatedAt": when, "label": ["name": NSNull(), "color": NSNull(), "pinned": false],
            ])
            return DemoFixture.SessionRecord(machine: template.machine, summary: summary, activities: [], details: [:])
        }
    }
}

extension DemoFixture {
    /// The fixture with `count` extra stopped chats on the computer of the demo's stopped Studio chat; unchanged for 0.
    func withOlderChats(count: Int, now: Date) throws -> DemoFixture {
        guard count > 0, let template = sessions.first(where: { $0.summary.id.hasPrefix(DemoOlderChats.templatePrefix) }) else {
            return self
        }
        return DemoFixture(machines: machines, sessions: sessions + (try DemoOlderChats.records(count: count, from: template, now: now)), notes: notes)
    }
}

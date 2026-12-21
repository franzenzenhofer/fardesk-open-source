import FardeskModels
import Foundation
import Testing
@testable import FardeskStore

/// The draft index: which chat has which draft, what it takes, and what goes first when the store is full.
struct DraftIndexTests {
    static let studio = UUID()
    static let laptop = UUID()
    static func key(_ session: String, on machine: UUID = studio) -> DraftKey { .chat(machineID: machine, sessionID: session) }

    static func record(_ size: Int) -> DraftFileRecord {
        DraftFileRecord(id: UUID(), kind: .picture, name: "picture.jpg", mediaType: "image/jpeg", size: size)
    }

    static func entry(_ key: DraftKey, text: String = "x", files: [DraftFileRecord] = [], at seconds: Double) -> DraftEntry {
        DraftEntry(key: key, text: text, files: files, updated: Date(timeIntervalSince1970: seconds))
    }

    @Test func aDraftIsFoundByItsChatAndCountsItsTextAndFiles() {
        var index = DraftIndex()
        let files = [Self.record(100), Self.record(50)]
        index.put(Self.entry(Self.key("s1"), text: "hello", files: files, at: 1))
        #expect(index.contains(Self.key("s1")) && !index.contains(Self.key("s2")) && !index.contains(.coordinator))
        #expect(index.entry(Self.key("s1"))?.text == "hello")
        #expect(index.bytes == 155)
        #expect(index.fileIDs == Set(files.map(\.id)))
        index.remove(Self.key("s1"))
        #expect(index.entries.isEmpty && index.bytes == 0)
    }

    @Test func theOldestDraftsGoFirstWhenTheLimitIsPassed() {
        var index = DraftIndex()
        index.put(Self.entry(Self.key("old"), files: [Self.record(400)], at: 1))
        index.put(Self.entry(Self.key("middle"), files: [Self.record(400)], at: 2))
        index.put(Self.entry(Self.key("new"), files: [Self.record(400)], at: 3))
        index.trim(limit: 900)
        #expect(!index.contains(Self.key("old")))
        #expect(index.contains(Self.key("middle")) && index.contains(Self.key("new")))
        index.trim(limit: 900)
        #expect(index.entries.count == 2, "under the limit nothing more goes")
    }

    @Test func aDraftTooBigAloneKeepsItsTextAndItsFirstFiles() {
        var index = DraftIndex()
        let first = Self.record(300)
        index.put(Self.entry(Self.key("old"), files: [Self.record(10)], at: 1))
        index.put(Self.entry(Self.key("big"), text: "keep me", files: [first, Self.record(300), Self.record(300)], at: 2))
        index.trim(limit: 400)
        #expect(!index.contains(Self.key("old")))
        #expect(index.entry(Self.key("big"))?.text == "keep me")
        #expect(index.entry(Self.key("big"))?.files == [first])
        index.trim(limit: 3)
        #expect(index.entry(Self.key("big"))?.files.isEmpty == true, "the text stays even past the limit")
    }

    @Test func aShortenedDraftReportsTheAttachmentsItLeavesOutInTheirOrder() {
        var index = DraftIndex()
        let first = Self.record(100)
        let second = Self.record(100)
        index.put(Self.entry(Self.key("big"), text: "x", files: [first, second], at: 1))
        let trim = index.trim(limit: 50)
        #expect(trim?.key == Self.key("big"), "it names the draft it shortened")
        #expect(trim?.files == [first, second], "newest first out, reported in the draft's order")
        #expect(index.entry(Self.key("big"))?.files.isEmpty == true)
        #expect(index.trim(limit: 50) == nil, "nothing more to report")
    }

    @Test func theReportNamesTheDraftThatWasShortenedAndNotTheOneThatWentWholly() {
        var index = DraftIndex()
        index.put(Self.entry(Self.key("old"), files: [Self.record(10)], at: 1))
        let first = Self.record(100)
        let second = Self.record(100)
        index.put(Self.entry(Self.key("big"), files: [first, second], at: 2))
        let trim = index.trim(limit: 150)
        #expect(!index.contains(Self.key("old")), "the older draft went whole")
        #expect(trim?.key == Self.key("big") && trim?.files == [second])
    }

    @Test func aDraftThatFitsReportsNothing() {
        var index = DraftIndex()
        index.put(Self.entry(Self.key("small"), files: [Self.record(100)], at: 1))
        #expect(index.trim(limit: 150) == nil, "nothing was left out")
        #expect(index.entry(Self.key("small"))?.files.count == 1)
    }

    @Test func aMovedDraftReplacesTheOneThereAndKeepsItsAge() {
        var index = DraftIndex()
        index.put(Self.entry(Self.key("start"), text: "typed", at: 5))
        index.put(Self.entry(Self.key("real"), text: "older", at: 1))
        index.move(Self.key("start"), to: Self.key("real"))
        #expect(!index.contains(Self.key("start")))
        #expect(index.entry(Self.key("real")) == Self.entry(Self.key("real"), text: "typed", at: 5))
        index.move(Self.key("gone"), to: Self.key("other"))
        index.move(Self.key("real"), to: Self.key("real"))
        #expect(index.entries.count == 1)
    }

    @Test func oneMachinesDraftsGoAndTheOthersStay() {
        var index = DraftIndex()
        index.put(Self.entry(Self.key("s1"), at: 1))
        index.put(Self.entry(Self.key("s1", on: Self.laptop), at: 1))
        index.put(Self.entry(.coordinator, at: 1))
        index.removeAll { $0.belongs(to: Self.studio) }
        #expect(Set(index.entries.keys) == [Self.key("s1", on: Self.laptop), .coordinator])
    }

    @Test func theIndexIsSavedAndReadBackAsItWas() throws {
        var index = DraftIndex()
        index.put(Self.entry(Self.key("s1"), text: "a", files: [Self.record(3)], at: 1))
        index.put(Self.entry(.coordinator, text: "b", at: 2))
        let data = try FardeskJSON.makeEncoder().encode(index)
        #expect(try FardeskJSON.makeDecoder().decode(DraftIndex.self, from: data) == index)
    }

    @Test func aKeySavedTwiceKeepsItsNewestDraft() throws {
        let json = """
            {"drafts":[{"key":{"coordinator":{}},"text":"old","files":[],"updated":"2026-01-01T00:00:00.000Z"},
            {"key":{"coordinator":{}},"text":"new","files":[],"updated":"2026-01-02T00:00:00.000Z"}]}
            """
        let index = try FardeskJSON.makeDecoder().decode(DraftIndex.self, from: Data(json.utf8))
        #expect(index.entry(.coordinator)?.text == "new")
    }

    @Test func spacesAloneAreNoDraft() {
        #expect(ComposerDraft(text: " \n ").isEmpty)
        #expect(!ComposerDraft(text: "a").isEmpty)
        let picture = DraftAttachment(id: UUID(), kind: .picture, name: "p.jpg", mediaType: "image/jpeg", data: Data([1]))
        #expect(!ComposerDraft(text: "", attachments: [picture]).isEmpty)
    }
}

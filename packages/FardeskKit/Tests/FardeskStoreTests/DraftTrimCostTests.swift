@testable import FardeskStore
import Foundation
import Testing

/// Typing below the storage limit costs no sort of every saved draft by age (#459).
@MainActor
struct DraftTrimCostTests {
    private static func key(_ number: Int) -> DraftKey { DraftIndexTests.key("s\(number)") }

    /// `count` drafts of 10 bytes each, the lowest number the oldest.
    private static func index(_ count: Int) -> DraftIndex {
        var index = DraftIndex()
        for number in 0..<count {
            index.put(DraftIndexTests.entry(key(number), text: "0123456789", at: Double(number)))
        }
        return index
    }

    @Test func atTheLimitNothingIsSortedAndOneByteOverDropsTheOldest() {
        var index = Self.index(500)
        #expect(index.trim(limit: 5_000) == nil)
        #expect(index.entries.count == 500 && index.ageSorts == 0, "at the limit: no sort")
        index.put(DraftIndexTests.entry(Self.key(499), text: "0123456789+", at: 499))
        index.trim(limit: 5_000)
        #expect(index.ageSorts == 1)
        #expect(!index.contains(Self.key(0)) && index.entries.count == 499, "one byte over: the oldest goes")
        #expect(index.entry(Self.key(499))?.text == "0123456789+", "the newest text survives")
    }

    @Test func aHundredKeystrokesAmongFiveHundredDrafts() {
        var index = Self.index(500)
        var spent = Duration.zero
        for stroke in 1...100 {
            index.put(DraftIndexTests.entry(Self.key(499), text: String(repeating: "a", count: stroke), at: 1_000 + Double(stroke)))
            spent += ContinuousClock().measure { index.trim(limit: DraftStore.byteLimit) }
        }
        print("MEASURE draft trim: \(spent) for 100 keystrokes among 500 drafts, \(index.ageSorts) age sorts")
        #expect(index.ageSorts == 0)
    }

    @Test func aRestartAfterTheLimitWasPassedRestoresTheSameFiles() async {
        let folder = DraftStoreTests.folder()
        let first = await DraftStoreTests.store(folder, limit: 250)
        let pictures = [DraftStoreTests.picture(100), DraftStoreTests.picture(100), DraftStoreTests.picture(100)]
        for (number, picture) in pictures.enumerated() {
            first.keep(ComposerDraft(text: "d", attachments: [picture]), for: Self.key(number), at: Date(timeIntervalSince1970: Double(number)))
        }
        DraftStoreTests.settle(first)
        let second = await DraftStoreTests.store(folder, limit: 250)
        #expect(!second.hasDraft(Self.key(0)))
        #expect(await second.draft(Self.key(1))?.attachments == [pictures[1]])
        #expect(await second.draft(Self.key(2))?.attachments == [pictures[2]])
        #expect(folder.storedIDs() == Set(pictures.dropFirst().map(\.id)))
    }
}

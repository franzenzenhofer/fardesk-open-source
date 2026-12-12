import FardeskStore
import Foundation
import Testing

/// The ten-item budget is decided when content lands in the composer (#417 R05): imports that finish in any order,
/// a removal while one loads, a restored draft and a failed send all go through `ComposerAttachments`.
struct ComposerBudgetTests {
    struct Item: Identifiable, Sendable, Equatable {
        let id: UUID
        init(_ id: UUID = UUID()) { self.id = id }
    }

    typealias Tray = ComposerAttachments<Item, Item>

    private static func items(_ count: Int) -> [Item] { (0..<count).map { _ in Item() } }

    @Test func admitTakesWhatFitsInOrderAndCountsTheRest() {
        let five = Self.items(5)
        let admitted = ComposerFileRules.admit(five, heldCount: 7)
        #expect(admitted.accepted == Array(five.prefix(3)) && admitted.dropped == 2)
        #expect(ComposerFileRules.admit(five, heldCount: 10).accepted.isEmpty)
        #expect(ComposerFileRules.admit(five, heldCount: 12).dropped == 5, "an over-full composer takes nothing")
        #expect(ComposerFileRules.admit(five, heldCount: 0).dropped == 0)
    }

    /// Nine held and two imports that each started with one free slot: whichever finishes first takes the slot.
    @Test(arguments: [true, false])
    func twoImportsFinishingInEitherOrderNeverPassTen(picturesFirst: Bool) {
        var tray = Tray(pictures: Self.items(5), files: Self.items(4))
        let picture = [Item()]
        let file = [Item()]
        let first = picturesFirst ? tray.add(pictures: picture) : tray.add(files: file)
        let second = picturesFirst ? tray.add(files: file) : tray.add(pictures: picture)
        #expect(tray.count == 10 && first == 0 && second == 1)
        #expect(tray.remainingSlots == 0)
    }

    @Test func aFullComposerTakesNothingAndSaysHowMany() {
        var tray = Tray(pictures: Self.items(10))
        let refused = tray.add(files: Self.items(2))
        #expect(refused == 2 && tray.count == 10)
        #expect(ComposerFileRules.droppedMessage(count: 2, noun: "file") == "2 files were not added: at most 10 pictures and files per message.")
        #expect(ComposerFileRules.droppedMessage(count: 1, noun: "picture") == "1 picture was not added: at most 10 pictures and files per message.")
        #expect(ComposerFileRules.droppedMessage(count: 0, noun: "file") == nil)
    }

    /// A picture removed while two files load frees exactly one slot for them.
    @Test func aRemovalDuringALoadFreesItsSlot() {
        var tray = Tray(pictures: Self.items(10))
        tray.remove(tray.pictures[3].id)
        let dropped = tray.add(files: Self.items(2))
        #expect(dropped == 1 && tray.count == 10 && tray.files.count == 1)
    }

    /// #328: the failed message's items come back first and are never dropped; of the items added since, as many stay as
    /// fit, and the rest are counted (they are still in Photos or Files).
    @Test func aFailedSendComesBackFirstAndOnlyNewerItemsCanBeLeftOut() {
        let failed = Tray(pictures: Self.items(6), files: Self.items(2))
        var tray = Tray(pictures: Self.items(1), files: Self.items(3))
        let newer = tray.ids
        let notKept = tray.restoreFailed(failed)
        #expect(notKept == 2 && tray.count == 10)
        #expect(Set(failed.ids).isSubset(of: Set(tray.ids)), "nothing of the failed message is lost")
        #expect(tray.pictures.prefix(6).map(\.id) == failed.pictures.map(\.id), "failed pictures first")
        #expect(tray.ids.filter { newer.contains($0) }.count == 2)
        #expect(ComposerFileRules.notKeptMessage(count: 2)?.hasPrefix("2 newer pictures and files were not kept") == true)
        var small = Tray(files: Self.items(1))
        let smallDropped = small.restoreFailed(Tray(pictures: Self.items(2)))
        #expect(smallDropped == 0 && small.count == 3)
    }

    @Test func takeAllEmptiesTheComposer() {
        var tray = Tray(pictures: Self.items(2), files: Self.items(1))
        let ids = tray.ids
        let sent = tray.takeAll()
        #expect(sent.ids == ids && tray.isEmpty)
    }

    /// A restored draft: its items first, items added meanwhile after them within the budget, and one the user removed
    /// while the draft loaded never comes back.
    @Test func aRestoredDraftMergesByIdAndKeepsARemovalMadeWhileItLoaded() {
        let shown = Item()
        let removed = Item()
        let loaded = Self.items(2)
        var tray = Tray(pictures: [shown, removed])
        let shownAtStart = Set(tray.ids)
        tray.remove(removed.id)
        let added = Self.items(9)
        let addedDropped = tray.add(files: added)
        #expect(addedDropped == 0)
        let draft = Tray(pictures: [shown, removed] + loaded)
        let dropped = tray.mergeRestored(draft, shownAtStart: shownAtStart)
        #expect(!tray.ids.contains(removed.id), "removed while loading")
        #expect(tray.pictures.map(\.id) == [shown.id] + loaded.map(\.id))
        #expect(tray.count == 10 && dropped == 2, "3 draft items + 7 of the 9 added")
    }
}

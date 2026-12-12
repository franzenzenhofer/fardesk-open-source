import CoreGraphics
import Foundation
import Testing

@testable import FardeskStore

/// The count-limited picture caches (#197): a limit, an optional cost ceiling, and a smaller size in the background.
struct BoundedCacheTests {
    @Test func holdsAtMostItsLimitAndShrinksToTheBackgroundLimitKeepingTheNewest() {
        let cache = BoundedCache<String, Int>(limit: 3, backgroundLimit: 1)
        for (index, key) in ["a", "b", "c", "d"].enumerated() { cache.set(index, for: key) }
        #expect(cache.count == 3 && cache.value(for: "a") == nil)
        #expect(cache.value(for: "b") == 1, "b is now the newest")
        cache.shrinkForBackground()
        #expect(cache.count == 1 && cache.value(for: "b") == 1 && cache.value(for: "d") == nil)
        cache.set(9, for: "e")
        cache.set(8, for: "f")
        #expect(cache.count == 3 && cache.value(for: "b") == 1, "the freed places are used again")
    }

    @Test func oldValuesGoWhileTheTotalCostIsOverItsCeilingButTheNewestStays() {
        let cache = BoundedCache<String, Int>(limit: 10, backgroundLimit: 2, costLimit: 10) { $0 }
        cache.set(4, for: "a")
        cache.set(4, for: "b")
        #expect(cache.totalCost == 8)
        cache.set(4, for: "c")
        #expect(cache.count == 2 && cache.value(for: "a") == nil && cache.totalCost == 8)
        cache.set(1, for: "b")
        #expect(cache.totalCost == 5, "a replaced value gives its cost back")
        cache.set(30, for: "huge")
        #expect(cache.count == 1 && cache.value(for: "huge") == 30 && cache.totalCost == 30)
        cache.set(2, for: "x")
        cache.shrinkForBackground()
        #expect(cache.totalCost == 2 && cache.count == 1)
    }
}

struct LRUCacheRemovalTests {
    @Test func removingTheOldestFreesAPlaceThatTheNextValueTakes() {
        var cache = LRUCache<String, Int>(limit: 2)
        #expect(cache.removeOldest() == nil)
        cache.set(1, for: "a")
        cache.set(2, for: "b")
        #expect(cache.removeOldest() == 1 && cache.keys == ["b"])
        #expect(cache.set(3, for: "c") == nil, "nothing had to go")
        #expect(cache.keys == ["c", "b"])
        #expect(cache.set(4, for: "d") == 2, "b went to make room")
        #expect(cache.set(5, for: "d") == 4, "the replaced value")
        #expect(cache.trim(to: 0) == [3, 5] && cache.count == 0)
    }

    /// A value that left the cache is freed (#330): the bounded cache and the shrink for the background release memory.
    @Test func aValueThatWentIsNoLongerHeld() {
        final class Picture: Sendable {}
        let cache = BoundedCache<Int, Picture>(limit: 4, backgroundLimit: 1)
        weak var gone: Picture?
        do {
            let first = Picture()
            gone = first
            cache.set(first, for: 0)
        }
        cache.set(Picture(), for: 1)
        #expect(gone != nil, "still held while it is in the cache")
        cache.shrinkForBackground()
        #expect(cache.count == 1)
        #expect(gone == nil, "the shrink for the background let it go")
    }
}

struct AttachmentPicturesMemoryTests {
    private func image(_ side: Int) -> CGImage? {
        CGContext(data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)?.makeImage()
    }

    @Test func keepsSixteenDecodedPicturesAndFourInTheBackground() throws {
        let folder = FileManager.default.temporaryDirectory.appending(path: "attachment-memory-\(UUID().uuidString)")
        let pictures = AttachmentPictures(folder: folder)
        let picture = try #require(image(8))
        for index in 0..<20 { pictures.remember(picture, for: "k\(index)") }
        #expect(pictures.memoryCountNow == AttachmentPictures.memoryCount && AttachmentPictures.memoryCount == 16)
        #expect(pictures.cached("k0") == nil && pictures.cached("k19") != nil)
        pictures.shrinkForBackground()
        #expect(pictures.memoryCountNow == AttachmentPictures.backgroundCount)
        #expect(pictures.cached("k19") != nil)
    }
}

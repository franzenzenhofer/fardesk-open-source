import CoreGraphics
import Foundation
import Testing

@testable import FardeskStore

/// The ThumbHash decoder, against what the reference JavaScript decoder of the same project gives for the same strings.
struct PictureBlurTests {
    private func pixel(_ image: CGImage, _ index: Int) -> [UInt8] {
        let bytes = [UInt8](image.dataProvider?.data as Data? ?? Data())
        let at = index < 0 ? bytes.count + index * 4 : index * 4
        return Array(bytes[at..<at + 4])
    }

    @Test func anOpaqueBlurDecodesToTheReferencePixels() throws {
        let image = try #require(PictureBlurs.decode("HFgGzZh/dYmHiIiHiIiHiI+I+Hh4"))
        #expect(image.width == 32 && image.height == 23)
        #expect(pixel(image, 0) == [255, 162, 0, 255])
        #expect(pixel(image, -1) == [0, 54, 239, 255])
    }

    @Test func aBlurWithTransparencyDecodesItsAlpha() throws {
        let image = try #require(PictureBlurs.decode("1JqAAwBYf3iHeHd4j4YIuI91iIh3iHg="))
        #expect(image.width == 19 && image.height == 32)
        #expect(pixel(image, 0) == [20, 203, 18, 255])
        #expect(pixel(image, -1) == [20, 203, 18, 21])
    }

    @Test func stringsThatAreNoThumbHashDecodeToNothingAndNeverCrash() {
        #expect(PictureBlurs.decode("not base64!") == nil)
        #expect(PictureBlurs.decode("AAAA") == nil, "too short")
        #expect(PictureBlurs.decode(Data(count: 65).base64EncodedString()) == nil, "too long")
        for seed in 0..<64 {
            let bytes = (0..<(6 + seed % 30)).map { UInt8(truncatingIfNeeded: $0 * 37 + seed * 11) }
            _ = PictureBlurs.decode(Data(bytes).base64EncodedString())
        }
        #expect(PictureBlurs.decode(Data([0, 0, 0, 0, 0, 0]).base64EncodedString()) == nil, "no width")
    }

    @Test func aBlurIsDecodedOnceAndKeptByItsString() async {
        let blurs = PictureBlurs(memoryCount: 2)
        #expect(blurs.cached("HFgGzZh/dYmHiIiHiIiHiI+I+Hh4") == nil)
        let first = await blurs.image("HFgGzZh/dYmHiIiHiIiHiI+I+Hh4")
        #expect(first != nil && blurs.cached("HFgGzZh/dYmHiIiHiIiHiI+I+Hh4") === first)
        #expect(await blurs.image("HFgGzZh/dYmHiIiHiIiHiI+I+Hh4") === first)
        #expect(await blurs.image("nope") == nil && blurs.count == 1)
        blurs.shrinkForBackground()
        #expect(blurs.count == 1, "the background keeps up to its own limit")
    }
}

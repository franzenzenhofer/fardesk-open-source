import CoreGraphics
import FardeskFixtures
import FardeskStore
import Foundation
import Testing

private actor FetchCounter {
    private(set) var count = 0
    func next() { count += 1 }
}

struct AttachmentPicturesTests {
    private static func pictureBytes(side: Int, shade: UInt8) throws -> Data {
        let context = try #require(CGContext(
            data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0,
            space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
        ))
        context.setFillColor(red: CGFloat(shade) / 255, green: 0.4, blue: 0.7, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        context.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
        context.fill(CGRect(x: side / 4, y: side / 4, width: side / 2, height: side / 3))
        let image = try #require(context.makeImage())
        return try #require(ImageCodec.jpeg(image, quality: 0.9))
    }

    private func folder(_ sandbox: StoreSandbox) -> URL {
        sandbox.root.appending(path: "attachments", directoryHint: .isDirectory)
    }

    @Test func theFileNameIsAStableHashOfTheKey() {
        let key = "7B2E0E0A-1111-2222-3333-444444444444/sess-1/tmp/uploads/a b.png"
        let name = AttachmentDiskCache.fileName(forKey: key)
        #expect(name == AttachmentDiskCache.fileName(forKey: key))
        #expect(name.count == 64 + ".jpg".count && name.hasSuffix(".jpg"))
        #expect(!name.dropLast(4).contains { !$0.isHexDigit })
        #expect(name != AttachmentDiskCache.fileName(forKey: key + "x"))
    }

    @Test func theTrimRemovesTheOldestFilesUntilTheRestFits() {
        let now = Date()
        func file(_ name: String, age: TimeInterval, size: Int) -> DiskFile {
            DiskFile(name: name, modified: now.addingTimeInterval(-age), size: size)
        }
        let files = [file("newest", age: 10, size: 40), file("oldest", age: 300, size: 40), file("middle", age: 100, size: 40)]
        #expect(AttachmentDiskCache.victims(in: files, limit: 120).isEmpty, "exactly at the limit stays")
        #expect(AttachmentDiskCache.victims(in: files, limit: 119) == ["oldest"])
        #expect(AttachmentDiskCache.victims(in: files, limit: 50) == ["oldest", "middle"])
        #expect(AttachmentDiskCache.victims(in: files, limit: 0) == ["oldest", "middle", "newest"])
        #expect(AttachmentDiskCache.byteLimit == 150_000_000)
    }

    @Test func aPictureIsFetchedOnceAcrossAppStarts() async throws {
        try await StoreSandbox.with { sandbox in
            let bytes = try Self.pictureBytes(side: 2400, shade: 80)
            let counter = FetchCounter()
            let fetch: @Sendable () async throws -> Data = {
                await counter.next()
                try await Task.sleep(for: .milliseconds(150))
                return bytes
            }
            let firstStart = AttachmentPictures(folder: folder(sandbox))
            let started = ContinuousClock.now
            async let one = firstStart.load("m/s/a.png", fetch: fetch)
            async let two = firstStart.load("m/s/a.png", fetch: fetch)
            let shown = try await (one, two)
            let fetchTime = started.duration(to: .now)
            #expect(await counter.count == 1, "two thumbnails of one picture share one fetch")
            #expect(max(shown.0.width, shown.0.height) == AttachmentPictures.maxPixelSize)

            let secondStart = AttachmentPictures(folder: folder(sandbox))
            #expect(secondStart.cached("m/s/a.png") == nil, "a new start has an empty memory")
            let restarted = ContinuousClock.now
            let again = try await secondStart.load("m/s/a.png", fetch: fetch)
            let diskTime = restarted.duration(to: .now)
            print("ATTACHMENT-MEASURE first start (fetch) \(fetchTime), after restart (disk) \(diskTime), fetches \(await counter.count)")
            #expect(await counter.count == 1, "after a restart the picture comes from the disk, not the machine")
            #expect(again.width == shown.0.width && again.height == shown.0.height)
            #expect(secondStart.cached("m/s/a.png") != nil, "and is in memory for the next frame")
        }
    }

    @Test func aPictureThatCannotBeDecodedFailsAndIsNotCached() async throws {
        try await StoreSandbox.with { sandbox in
            let pictures = AttachmentPictures(folder: folder(sandbox))
            await #expect(throws: AttachmentPictureError.undecodable) {
                try await pictures.load("m/s/broken", fetch: { Data("not a picture".utf8) })
            }
            #expect(ImageDiskStore(folder: folder(sandbox)).files().isEmpty)
        }
    }

    @Test func theDiskCacheStaysWithinItsLimitByRemovingTheOldest() async throws {
        try await StoreSandbox.with { sandbox in
            let store = ImageDiskStore(folder: folder(sandbox))
            let limit = try Self.pictureBytes(side: 400, shade: 0).count * 2
            let pictures = AttachmentPictures(folder: folder(sandbox), byteLimit: limit)
            var keys: [String] = []
            for index in 0..<6 {
                let key = "m/s/\(index).png"
                keys.append(key)
                let bytes = try Self.pictureBytes(side: 400 + index, shade: UInt8(index * 40))
                _ = try await pictures.load(key, fetch: { bytes })
                try await Task.sleep(for: .milliseconds(30))
            }
            let files = store.files()
            #expect(files.reduce(0) { $0 + $1.size } <= limit)
            #expect(files.count >= 1 && files.count < 6)
            let newest = AttachmentDiskCache.fileName(forKey: keys[5])
            let oldest = AttachmentDiskCache.fileName(forKey: keys[0])
            #expect(files.contains { $0.name == newest }, "the newest picture stays")
            #expect(!files.contains { $0.name == oldest }, "the oldest picture went first")
        }
    }
}

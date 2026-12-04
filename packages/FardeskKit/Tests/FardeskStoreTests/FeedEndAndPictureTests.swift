import CoreGraphics
@testable import FardeskStore
import Foundation
import ImageIO
import Testing
import UniformTypeIdentifiers

/// Seen on the owner's phone on 2026-11-24: pictures that said "not available" after the app was left while they
/// loaded. (The feed's end is the system's job since round 11: see `FeedPinning` and `FeedView`.)
struct SentPictureTests {
    private func png(width: Int, height: Int) throws -> Data {
        let space = CGColorSpaceCreateDeviceRGB()
        let context = try #require(CGContext(
            data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: space,
            bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
        ))
        context.setFillColor(CGColor(red: 1, green: 0.43, blue: 0.05, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: width, height: height))
        let image = try #require(context.makeImage())
        let data = NSMutableData()
        let destination = try #require(CGImageDestinationCreateWithData(data, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(destination, image, nil)
        #expect(CGImageDestinationFinalize(destination))
        return data as Data
    }

    private func folder() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appending(path: "fardesk-pictures-\(UUID().uuidString)", directoryHint: .isDirectory)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        return url
    }

    @Test func aPictureThisDeviceSentIsShownWithoutAskingTheMachine() async throws {
        let cache = try folder()
        let machine = UUID()
        let key = AttachmentPictures.storedKey(machineID: machine, sessionID: "chat-1", path: "/work/.fardesk/attachments/a.png")
        #expect(key == "\(machine.uuidString)/chat-1/work/.fardesk/attachments/a.png")
        let sent = AttachmentPictures(folder: cache)
        sent.keep(try png(width: 40, height: 30), for: key)
        #expect(sent.cached(key)?.width == 40, "in memory at once: the row draws it in its first frame")

        // After a new launch the memory is empty: the picture comes from disk, and the machine is not asked.
        let afterLaunch = AttachmentPictures(folder: cache)
        let image = try await afterLaunch.load(key) { throw URLError(.networkConnectionLost) }
        #expect(image.width == 40 && image.height == 30)
    }

    @Test func aFailedLoadIsNotRememberedSoTheNextTryAsksAgain() async throws {
        let pictures = AttachmentPictures(folder: try folder())
        let bytes = try png(width: 20, height: 20)
        await #expect(throws: URLError.self) {
            _ = try await pictures.load("k") { throw URLError(.networkConnectionLost) }
        }
        let image = try await pictures.load("k") { bytes }
        #expect(image.width == 20, "the app was left while it loaded; the second try gets the picture")
    }

    @Test func bytesThatAreNoPictureAreNotKept() throws {
        let pictures = AttachmentPictures(folder: try folder())
        pictures.keep(Data("not a picture".utf8), for: "k")
        #expect(pictures.cached("k") == nil)
    }
}

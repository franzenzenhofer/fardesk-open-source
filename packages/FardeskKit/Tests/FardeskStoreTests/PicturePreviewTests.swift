import CoreGraphics
import FardeskFixtures
import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

/// Feature "picture-preview" (#197): the measured size and blur of a picture reach the attached file of its row.
struct PicturePreviewTests {
    private static let path = "/Users/dev/smear-studio/.fardesk/attachments/20261114T090006000Z-picture-1.png"

    private func user(_ json: String) throws -> UserActivity {
        try FardeskJSON.makeDecoder().decode(UserActivity.self, from: Data(json.utf8))
    }

    @Test func theFixtureRowCarriesItsPictureToTheAttachedFile() throws {
        guard case .user(let row) = try Fixtures.decode(Activity.self, "Activity", "userPictures") else {
            Issue.record("the fixture is a user row")
            return
        }
        let facts = PictureFacts(path: Self.path, width: 1200, height: 900, blur: "HFgGzZiPhYmIiHh4iIiIeH+I93iI")
        #expect(row.pictures == [facts])
        #expect(abs(facts.aspectRatio - 4.0 / 3.0) < 0.0001)
        let blocks = FeedBlock.group([.user(row)])
        guard case .user(_, _, let files, _) = blocks.first else {
            Issue.record("one own row")
            return
        }
        #expect(files.map(\.picture) == [facts])
        #expect(files.first?.pixelSize == CGSize(width: 1200, height: 900), "the row measurer reads this")
    }

    @Test func aRowWithoutPicturesOrWithUnreadableOnesIsTheRowOfAnOlderDaemon() throws {
        let plain = try user(#"{"id":"u1","ts":"2026-11-14T09:00:05.000Z","text":"hi\nAttached image: /a.png"}"#)
        #expect(plain.pictures == nil)
        #expect(AttachedFiles(parsing: plain.text, pictures: plain.pictures ?? []).files.first?.picture == nil)
        let zero = try user(#"{"id":"u1","ts":"2026-11-14T09:00:05.000Z","text":"hi","pictures":[{"path":"/a.png","width":0,"height":5}]}"#)
        #expect(zero.pictures == nil, "a size of zero is no measurement")
        let odd = try user(#"{"id":"u1","ts":"2026-11-14T09:00:05.000Z","text":"hi","pictures":"soon"}"#)
        #expect(odd.text == "hi" && odd.pictures == nil)
        let noBlur = try user(#"{"id":"u1","ts":"2026-11-14T09:00:05.000Z","text":"hi","pictures":[{"path":"/a.png","width":4,"height":5,"blur":7}]}"#)
        #expect(noBlur.pictures == [PictureFacts(path: "/a.png", width: 4, height: 5, blur: nil)], "a blur it cannot read leaves the size")
    }

    @Test func picturesMatchTheirFilesByPathAndNeverAttachToOtherKinds() {
        let facts = PictureFacts(path: "/a.png", width: 4, height: 3, blur: nil)
        let text = "look\nAttached image: /b.png\nAttached image: /a.png\nAttached audio: /a.png"
        let files = AttachedFiles(parsing: text, pictures: [facts]).files
        #expect(files.map(\.picture) == [nil, facts, nil])
        #expect(files.map(\.pixelSize) == [nil, CGSize(width: 4, height: 3), nil])
    }

    @Test func aRowRoundTripsWithItsPictures() throws {
        guard case .user(let row) = try Fixtures.decode(Activity.self, "Activity", "userPictures") else { return }
        let again = try FardeskJSON.makeDecoder().decode(UserActivity.self, from: FardeskJSON.makeEncoder().encode(row))
        #expect(again == row)
    }
}

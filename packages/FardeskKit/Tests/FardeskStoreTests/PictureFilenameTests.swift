import Testing

@testable import FardeskStore

@Suite("A composer picture is named with the daemon's own extension, so it is stored with one extension")
struct PictureFilenameTests {
    @Test("A JPEG is picture-N.jpg, never .jpeg")
    func jpeg() {
        #expect(OutgoingAttachment.pictureFilename(number: 1, mediaType: "image/jpeg") == "picture-1.jpg")
        #expect(OutgoingAttachment.pictureFilename(number: 3, mediaType: "IMAGE/JPEG") == "picture-3.jpg")
    }

    @Test("A PNG keeps .png")
    func png() {
        #expect(OutgoingAttachment.pictureFilename(number: 2, mediaType: "image/png") == "picture-2.png")
    }
}

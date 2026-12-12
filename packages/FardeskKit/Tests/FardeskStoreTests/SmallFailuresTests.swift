import FardeskStore
import Foundation
import Testing

/// The app says each small failure where it happened (#344): pictures that cannot be read, a scanner whose camera did
/// not start or could not take the photo, and a background grant that ends once, also when iOS's time runs out first.
@MainActor
struct SmallFailuresTests {
    @Test func unreadablePicturesAreCountedAndSaid() {
        #expect(ComposerImageSizing.unreadableMessage(count: 0) == nil, "all pictures came: nothing to say")
        #expect(ComposerImageSizing.unreadableMessage(count: 1) == "1 picture could not be read and was not attached.")
        #expect(ComposerImageSizing.unreadableMessage(count: 3) == "3 pictures could not be read and were not attached.")
    }

    @Test func aCameraThatFailedIsNotTakenForAPhotoWithoutACode() {
        let started = ScannerNote.cameraDidNotStart("The camera is in use by another app.")
        let captured = ScannerNote.photoFailed("The capture was interrupted.")
        #expect(started.contains("The camera is in use by another app."))
        #expect(captured.contains("The capture was interrupted."))
        #expect(Set([started, captured, TailscaleRequirement.noCodeInPhoto]).count == 3, "three causes, three sentences")
    }

    @Test func aBackgroundGrantEndsOnceWhicheverComesFirst() {
        var ends = 0
        let grant = BackgroundGrant()
        grant.started { ends += 1 }
        #expect(grant.isOpen)
        grant.finish()
        grant.finish()
        #expect(ends == 1 && !grant.isOpen, "the expiration handler and the finished work both end it: once")
        let unstarted = BackgroundGrant()
        unstarted.finish()
        #expect(!unstarted.isOpen)
    }
}

import FardeskFixtures
import FardeskModels
@testable import FardeskStore
import Testing

struct ChatImagePresentationTests {
    @Test func aGeneratedPictureCannotBeRemovedAndSaysSo() throws {
        let label = try Fixtures.session("labelledAutomatic").label
        let shown = ChatImagePresentation(label: label)
        #expect(label.imageSource == .auto && label.nameSource == .auto)
        #expect(shown.isGenerated && !shown.offersRemove)
        #expect(shown.generatedNote == "Generated picture. Choose your own, or ask the coordinator for one.")
    }

    @Test func theUsersOwnPictureCanBeRemoved() throws {
        let label = try Fixtures.session("labelledByUser").label
        let shown = ChatImagePresentation(label: label)
        #expect(label.image != nil && !shown.isGenerated)
        #expect(shown.offersRemove && shown.generatedNote == nil)
    }

    @Test func noPictureOffersNothingToRemove() {
        let shown = ChatImagePresentation(label: .none)
        #expect(!shown.offersRemove && shown.generatedNote == nil)
    }

    @Test func anUnknownSourceCountsAsTheUsers() {
        let label = SessionLabel(name: nil, color: nil, pinned: false, image: "9c1d07be24a683fa", imageSource: .unknown)
        #expect(ChatImagePresentation(label: label).offersRemove)
    }
}

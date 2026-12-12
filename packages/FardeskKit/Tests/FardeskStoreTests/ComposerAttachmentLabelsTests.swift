import FardeskStore
import Testing

/// Each Remove control names its attachment (#420): by position, and a file by name too, so VoiceOver tells them apart
/// without looking at what sits next to it.
struct ComposerAttachmentLabelsTests {
    @Test func picturesAreToldApartByPosition() {
        #expect(ComposerAttachmentLabels.remove(.picture, position: 2, of: 3) == "Remove picture 2 of 3")
        #expect(ComposerAttachmentLabels.item(.picture, position: 2, of: 3) == "Picture 2 of 3")
        #expect(ComposerAttachmentLabels.removeIdentifier(.picture, position: 2) == "remove-picture-2")
    }

    @Test func sameNamedFilesStillDifferByPosition() {
        let first = ComposerAttachmentLabels.remove(.file(name: "report.pdf"), position: 1, of: 2)
        let second = ComposerAttachmentLabels.remove(.file(name: "report.pdf"), position: 2, of: 2)
        #expect(first == "Remove file report.pdf, 1 of 2" && second == "Remove file report.pdf, 2 of 2")
        #expect(ComposerAttachmentLabels.item(.file(name: "report.pdf"), position: 1, of: 2) == "File report.pdf, 1 of 2")
        #expect(ComposerAttachmentLabels.remove(.file(name: " "), position: 1, of: 1) == "Remove file 1 of 1", "no name, still a position")
        #expect(ComposerAttachmentLabels.removeIdentifier(.file(name: "report.pdf"), position: 2) == "remove-file-2")
    }

    @Test func oneItemAndVoiceRecordings() {
        #expect(ComposerAttachmentLabels.remove(.picture, position: 1, of: 1) == "Remove picture 1 of 1")
        #expect(ComposerAttachmentLabels.remove(.recording, position: 1, of: 2) == "Remove voice recording 1 of 2")
        #expect(ComposerAttachmentLabels.item(.recording, position: 2, of: 2) == "Voice recording 2 of 2")
        #expect(ComposerAttachmentLabels.removeIdentifier(.recording, position: 1) == "remove-recording-1")
    }
}

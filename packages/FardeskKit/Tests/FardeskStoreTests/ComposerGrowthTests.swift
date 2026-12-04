import Foundation
import Testing
@testable import FardeskStore

/// Chat feel spec 3.2: the reply field grows from 35 pt to 98 pt (142 pt on an iPad and the Mac), by whole lines.
struct ComposerGrowthTests {
    @Test func theBoxStartsAt35AndStopsAt98OrOn142OnLargeScreens() {
        #expect(ComposerGrowth.minHeight == 35)
        #expect(ComposerGrowth.maxHeight(largeScreen: false) == 98)
        #expect(ComposerGrowth.maxHeight(largeScreen: true) == 142)
    }

    @Test func oneLineAndItsInsetsFitTheSmallestBox() {
        // The body text of a phone at the default size: one line is about 20.3 pt.
        #expect(20.3 + 2 * ComposerGrowth.verticalInset <= ComposerGrowth.minHeight)
    }

    @Test func everyWholeLineUnderTheCapIsShownBeforeTheTextScrolls() {
        #expect(ComposerGrowth.maxLines(lineHeight: 20.3, largeScreen: false) == 4)
        #expect(ComposerGrowth.maxLines(lineHeight: 20.3, largeScreen: true) == 6)
        // The Mac's body text is smaller: more lines fit the same cap.
        #expect(ComposerGrowth.maxLines(lineHeight: 16, largeScreen: true) == 8)
        for lines in [4, 6] {
            let large = lines == 6
            let height = Double(lines) * 20.3 + 2 * ComposerGrowth.verticalInset
            #expect(height <= ComposerGrowth.maxHeight(largeScreen: large), "\(lines) lines stay under the cap")
            #expect(height + 20.3 > ComposerGrowth.maxHeight(largeScreen: large), "one line more would pass it")
        }
    }

    @Test func aHugeTextSizeStillShowsOneLine() {
        #expect(ComposerGrowth.maxLines(lineHeight: 120, largeScreen: false) == 1)
        #expect(ComposerGrowth.maxLines(lineHeight: 0, largeScreen: false) == 1)
    }
}

import Foundation

/// How tall the reply field is (chat feel spec 3.2): the rounded box is 35 pt with one line and grows by whole lines up
/// to 98 pt on a phone, 142 pt on an iPad and the Mac; more text scrolls inside it. The growth itself is SwiftUI's
/// (a vertical text field with a line limit); these numbers set its limits, and `Motion.state` animates it.
public enum ComposerGrowth {
    /// The box with one line of text.
    public static let minHeight: Double = 35
    /// The most the box grows to on a phone.
    public static let phoneMaxHeight: Double = 98
    /// The most the box grows to on an iPad and the Mac.
    public static let largeMaxHeight: Double = 142
    /// Space above and below the text inside the box.
    public static let verticalInset: Double = 6

    public static func maxHeight(largeScreen: Bool) -> Double {
        largeScreen ? largeMaxHeight : phoneMaxHeight
    }

    /// The most lines the box shows before its text scrolls: every whole line that fits under the cap, at least one.
    /// `lineHeight` is the height of one line of the field's font at the current text size.
    public static func maxLines(lineHeight: Double, largeScreen: Bool) -> Int {
        guard lineHeight > 0 else { return 1 }
        let room = maxHeight(largeScreen: largeScreen) - 2 * verticalInset
        return max(1, Int((room / lineHeight).rounded(.down)))
    }
}

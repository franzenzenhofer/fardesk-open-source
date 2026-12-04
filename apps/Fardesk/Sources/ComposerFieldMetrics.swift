import FardeskStore
import SwiftUI
#if os(iOS)
import UIKit
#else
import AppKit
#endif

/// The numbers of `ComposerGrowth` for this device and text size: the larger cap on an iPad and the Mac, and the most
/// lines the reply field shows before its text scrolls, from the height of one line of body text at the current size.
@MainActor
enum ComposerFieldMetrics {
    static var largeScreen: Bool {
        #if os(iOS)
        UIDevice.current.userInterfaceIdiom == .pad
        #else
        true
        #endif
    }

    static func maxLines(_ size: DynamicTypeSize) -> Int {
        ComposerGrowth.maxLines(lineHeight: bodyLineHeight(size), largeScreen: largeScreen)
    }

    /// The mic inside the box is held to the height of one line, so a single line keeps the box at its smallest.
    static var lineSlot: CGFloat { ComposerGrowth.minHeight - 2 * ComposerGrowth.verticalInset }

    private static func bodyLineHeight(_ size: DynamicTypeSize) -> Double {
        #if os(iOS)
        let traits = UITraitCollection(preferredContentSizeCategory: UIContentSizeCategory(size))
        return UIFont.preferredFont(forTextStyle: .body, compatibleWith: traits).lineHeight
        #else
        return NSLayoutManager().defaultLineHeight(for: NSFont.preferredFont(forTextStyle: .body))
        #endif
    }
}

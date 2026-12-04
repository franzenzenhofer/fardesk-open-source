import FardeskStore
import SwiftUI

/// Reports where a row of the feed is laid out in the feed's content (`FeedAnchor.contentSpace`), for the row being
/// read (`FeedScrollMemory`): it is chosen from these frames right before a render lands and measured again after.
///
/// A frame in the content does not change while the feed scrolls, only when a layout moves or resizes the row, so the
/// action runs on layouts, never per frame of a scroll. What SwiftUI itself does per scroll frame to know that (one
/// frame conversion per drawn row at most) is not measured here.
struct RowFrameReport: ViewModifier {
    let id: String
    let report: (String, RowFrame?) -> Void

    func body(content: Content) -> some View {
        content
            .onGeometryChange(for: RowFrame.self) { proxy in
                let frame = proxy.frame(in: .named(FeedAnchor.contentSpace))
                return RowFrame(top: frame.minY, bottom: frame.maxY)
            } action: { report(id, $0) }
            .onDisappear { report(id, nil) }
    }
}

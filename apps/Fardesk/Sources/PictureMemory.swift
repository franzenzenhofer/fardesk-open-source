import FardeskStore
import SwiftUI

/// Every in-memory picture cache of the app, each with its count limit: decoded message pictures
/// (`AttachmentPictures`, 16), decoded blurs (`PictureBlurs`, 128) and chat images (`ChatImageCache`, 128). They shrink
/// together when the app goes to the background and when the system runs short of memory; the disk caches keep all.
enum PictureMemory {
    static func shrink() {
        AttachmentPictures.shared.shrinkForBackground()
        PictureBlurs.shared.shrinkForBackground()
        ChatImageCache.shared.shrinkForBackground()
    }
}

extension View {
    /// Shrinks the picture caches when the system warns that memory runs short (iOS; the Mac has no such warning).
    func shrinksPicturesOnMemoryWarning() -> some View {
        #if os(iOS)
        onReceive(NotificationCenter.default.publisher(for: UIApplication.didReceiveMemoryWarningNotification)) { _ in PictureMemory.shrink() }
        #else
        self
        #endif
    }
}

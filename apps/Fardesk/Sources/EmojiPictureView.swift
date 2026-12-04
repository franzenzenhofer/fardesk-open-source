import FardeskStore
import SwiftUI

/// The emoji picture of a chat (`EmojiPicture`), filling its frame: a big emoji and a small companion on a soft
/// colour, each a little tilted. Drawn here, so it is there with the first frame; the caller clips it to a circle.
struct EmojiPictureView: View {
    let picture: EmojiPicture
    @Environment(\.layoutDirection) private var layoutDirection

    private typealias Layout = EmojiPicture.Layout
    /// The state badge follows the reading direction, so the companion keeps to the opposite corner in both.
    private var trailing: CGFloat { layoutDirection == .rightToLeft ? -1 : 1 }

    var body: some View {
        GeometryReader { proxy in
            let side = min(proxy.size.width, proxy.size.height)
            ZStack {
                Color(hex: picture.backgroundHex)
                glyph(picture.emoji, size: Layout.emojiSize, tilt: picture.tiltDegrees, offset: place(Layout.emojiOffsetX, Layout.emojiOffsetY), side: side)
                glyph(picture.companion, size: Layout.companionSize, tilt: picture.companionTiltDegrees, offset: place(Layout.companionOffsetX, Layout.companionOffsetY), side: side)
            }
            .frame(width: proxy.size.width, height: proxy.size.height)
        }
        .accessibilityHidden(true)
    }

    private func place(_ x: Double, _ y: Double) -> CGSize {
        CGSize(width: x * trailing, height: y)
    }

    private func glyph(_ emoji: String, size: Double, tilt: Double, offset: CGSize, side: CGFloat) -> some View {
        Text(emoji)
            .font(.system(size: side * size))
            .rotationEffect(.degrees(tilt))
            .offset(x: side * offset.width, y: side * offset.height)
    }
}

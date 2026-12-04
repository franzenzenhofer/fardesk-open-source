import FardeskModels
import SwiftUI

/// A measured picture in its final size from the first frame (fitted like the picture itself: aspect fit, at most
/// `maxHeight` high): a neutral fill, the blur over it, then the picture fading in over 0.2 s. A picture that could not
/// be loaded keeps the blur and shows the broken-picture symbol at 60 %. Every layer takes the same size, so nothing
/// moves when the picture arrives.
struct ReservedPicture: View {
    let picture: PictureFacts
    let blur: CGImage?
    let image: CGImage?
    let failed: Bool
    let maxHeight: Double

    private static let brokenOpacity = 0.6

    private var size: CGSize { CGSize(width: picture.width, height: picture.height) }

    var body: some View {
        ZStack {
            Rectangle()
                .fill(.secondary.opacity(0.12))
                .aspectRatio(size, contentMode: .fit)
            if let blur {
                layer(blur)
            }
            if let image {
                layer(image).transition(.opacity)
            }
            if failed {
                Image(systemName: "photo.badge.exclamationmark")
                    .font(.title2)
                    .padding(10)
                    .background(.regularMaterial, in: .circle)
                    .opacity(Self.brokenOpacity)
                    .accessibilityHidden(true)
            }
        }
        .frame(maxHeight: maxHeight)
        .animation(Motion.fade, value: image != nil)
    }

    private func layer(_ picture: CGImage) -> some View {
        Image(decorative: picture, scale: 1)
            .resizable()
            .aspectRatio(size, contentMode: .fit)
    }
}

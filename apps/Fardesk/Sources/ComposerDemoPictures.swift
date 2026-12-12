import CoreGraphics
import FardeskStore
import SwiftUI
import UniformTypeIdentifiers

/// Pictures put into the composer without the photo picker, for the composer tests (`DebugFlags.composerPictures`
/// and `composerPicturesOnFocus`): plain grey squares that go through the same loader as a picked photo. Both counts
/// are zero in a Release build, and then this does nothing.
struct ComposerDemoPictures: ViewModifier {
    @Binding var field: ComposerFieldState
    let isFocused: Bool
    @State private var placedOnFocus = false

    func body(content: Content) -> some View {
        content
            .task {
                guard DebugFlags.composerPictures > 0 else { return }
                _ = field.contents.attachments.add(pictures: Self.make(DebugFlags.composerPictures))
            }
            .task(id: isFocused) {
                guard isFocused, !placedOnFocus, DebugFlags.composerPicturesOnFocus > 0 else { return }
                // The keyboard is fully up before the pictures come: the order of the owner's report.
                try? await Task.sleep(for: .seconds(1))
                guard !Task.isCancelled else { return }
                placedOnFocus = true
                _ = field.contents.attachments.add(pictures: Self.make(DebugFlags.composerPicturesOnFocus))
            }
    }

    private static func make(_ count: Int) -> [ComposerImage] {
        (0..<count).compactMap { picture(shade: $0.isMultiple(of: 2) ? 0.25 : 0.55) }
    }

    private static func picture(shade: Double) -> ComposerImage? {
        let side = 256
        guard let space = CGColorSpace(name: CGColorSpace.sRGB),
            let context = CGContext(
                data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0, space: space,
                bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
            )
        else { return nil }
        context.setFillColor(gray: 0.9, alpha: 1)
        context.fill(CGRect(x: 0, y: 0, width: side, height: side))
        context.setFillColor(gray: shade, alpha: 1)
        context.fill(CGRect(x: side / 4, y: side / 4, width: side / 2, height: side / 2))
        guard let image = context.makeImage(), let png = ComposerImageLoader.encode(image, as: .png) else { return nil }
        return ComposerImageLoader.make(from: png)
    }
}

extension View {
    func composerDemoPictures(_ field: Binding<ComposerFieldState>, isFocused: Bool) -> some View {
        modifier(ComposerDemoPictures(field: field, isFocused: isFocused))
    }
}

import FardeskStore
import SwiftUI

/// Thumbnails of the attached pictures above the reply field, each with a remove button. A few fit
/// in a plain row; more scroll sideways. Each thumbnail and its button say which picture they are (#420).
struct ComposerImageStrip: View {
    let images: [ComposerImage]
    let onRemove: (ComposerImage.ID) -> Void

    var body: some View {
        HorizontalFit { row }
    }

    private var row: some View {
        HStack(spacing: 12) {
            ForEach(Array(images.enumerated()), id: \.element.id) { index, image in thumbnail(image, position: index + 1) }
        }
    }

    private func thumbnail(_ image: ComposerImage, position: Int) -> some View {
        Image(image.preview, scale: 1, label: Text(ComposerAttachmentLabels.item(.picture, position: position, of: images.count)))
            .resizable()
            .scaledToFill()
            .frame(width: 72, height: 72)
            .clipShape(.rect(cornerRadius: 12))
            .overlay(alignment: .topTrailing) {
                Button(
                    ComposerAttachmentLabels.remove(.picture, position: position, of: images.count),
                    systemImage: "xmark.circle.fill"
                ) { onRemove(image.id) }
                    .labelStyle(.iconOnly)
                    .font(.title3)
                    .symbolRenderingMode(.palette)
                    .foregroundStyle(.white, .black.opacity(0.65))
                    .buttonStyle(.plain)
                    .accessibilityIdentifier(ComposerAttachmentLabels.removeIdentifier(.picture, position: position))
                    .offset(x: 6, y: -6)
            }
            .padding(.top, 6)
            .padding(.trailing, 6)
    }
}

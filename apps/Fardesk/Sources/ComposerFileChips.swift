import FardeskStore
import SwiftUI

/// Chips for the attached files above the reply field: document icon, file name, remove button. The button names its
/// file and position, so two files of the same name are told apart (#420).
struct ComposerFileChips: View {
    let files: [ComposerFile]
    let onRemove: (ComposerFile.ID) -> Void

    var body: some View {
        HorizontalFit { row }
    }

    private var row: some View {
        HStack(spacing: 8) {
            ForEach(Array(files.enumerated()), id: \.element.id) { index, file in chip(file, position: index + 1) }
        }
    }

    private func chip(_ file: ComposerFile, position: Int) -> some View {
        let kind = ComposerAttachmentLabels.Kind.file(name: file.name)
        return HStack(spacing: 6) {
            Image(systemName: "doc.fill").foregroundStyle(.secondary).accessibilityHidden(true)
            Text(file.name).font(.body).lineLimit(1).truncationMode(.middle).frame(maxWidth: 200)
                .accessibilityLabel(ComposerAttachmentLabels.item(kind, position: position, of: files.count))
            Button(ComposerAttachmentLabels.remove(kind, position: position, of: files.count), systemImage: "xmark.circle.fill") {
                onRemove(file.id)
            }
            .labelStyle(.iconOnly)
            .buttonStyle(.plain)
            .foregroundStyle(.secondary)
            .accessibilityIdentifier(ComposerAttachmentLabels.removeIdentifier(kind, position: position))
        }
        .padding(.horizontal, 10)
        .padding(.vertical, 6)
        .background(Fill.chip, in: .capsule)
    }
}

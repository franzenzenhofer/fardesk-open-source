#if os(iOS)
import FardeskStore
import SwiftUI

/// One row per pending voice recording above the reply field (#415), each with a remove button that names it (#420).
struct ComposerVoiceClips: View {
    let clips: [VoiceClip]
    let onRemove: (UUID) -> Void

    var body: some View {
        ForEach(Array(clips.enumerated()), id: \.element.id) { index, clip in
            HStack {
                Label("Voice recording attached", systemImage: "waveform")
                    .accessibilityLabel(ComposerAttachmentLabels.item(.recording, position: index + 1, of: clips.count))
                Button(
                    ComposerAttachmentLabels.remove(.recording, position: index + 1, of: clips.count),
                    systemImage: "xmark.circle.fill"
                ) { onRemove(clip.id) }
                .labelStyle(.iconOnly)
                .buttonStyle(.plain)
                .accessibilityIdentifier(ComposerAttachmentLabels.removeIdentifier(.recording, position: index + 1))
            }
            .font(.body)
            .foregroundStyle(.secondary)
        }
    }
}
#endif

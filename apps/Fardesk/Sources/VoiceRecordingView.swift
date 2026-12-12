import FardeskStore
import SwiftUI

/// The composer while recording: elapsed time and level on top, the live transcript (still-changing
/// words lighter), an X to discard and a large check mark to finish and send. Tapping the transcript
/// stops and moves the text into the field for editing.
struct VoiceRecordingView: View {
    let elapsed: Double
    let level: Double
    let committed: String
    let volatile: String
    /// After Stop, while the last words are finalized (#416): the transcript and Send wait, Cancel still ends it at once.
    var isFinishing = false
    let onCancel: () -> Void
    let onEdit: () -> Void
    let onSend: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 10) {
                Image(systemName: "record.circle.fill").foregroundStyle(StateColor.ok).accessibilityHidden(true)
                if isFinishing {
                    Text("Finishing...").font(.body).foregroundStyle(.secondary).accessibilityIdentifier("voice-finishing")
                } else {
                    Text(ElapsedLabel.text(seconds: elapsed)).font(.body.monospacedDigit())
                    LevelMeter(level: level).padding(.leading, 2)
                }
            }
            Button(action: onEdit) { transcript.frame(maxWidth: .infinity, alignment: .leading) }
                .buttonStyle(.plain)
                .disabled(isFinishing)
                .accessibilityHint("Stops recording and lets you edit the text")
            HStack {
                Button(isFinishing ? "Cancel" : "Discard recording", systemImage: "xmark", action: onCancel)
                    .labelStyle(.iconOnly)
                    .font(.title2)
                    .buttonStyle(.bordered)
                    .buttonBorderShape(.circle)
                    .controlSize(.large)
                Spacer()
                Button("Stop and send", systemImage: "checkmark", action: onSend)
                    .labelStyle(.iconOnly)
                    .font(.title.bold())
                    .buttonStyle(.borderedProminent)
                    .buttonBorderShape(.circle)
                    .controlSize(.extraLarge)
                    .tint(StateColor.ok)
                    .disabled(isFinishing)
            }
        }
    }

    private var transcript: Text {
        if committed.isEmpty, volatile.isEmpty {
            return Text("Listening...").font(.body).foregroundStyle(.secondary)
        }
        var settled = AttributedString(committed)
        settled.foregroundColor = .primary
        var changing = AttributedString((committed.isEmpty || volatile.isEmpty ? "" : " ") + volatile)
        changing.foregroundColor = .secondary
        return Text(settled + changing).font(.body)
    }
}

/// The live level across the full width (owner, 2026-11-24, Codex direction B): wide green bars centred on the middle
/// line, newest on the right and deepest, sampled every 40 ms while this view is on screen.
struct LevelMeter: View {
    let level: Double
    @State private var history = LevelHistory()
    @State private var latest = 0.0
    private let barWidth = 5.0

    var body: some View {
        Canvas { context, size in
            let count = Double(LevelHistory.count)
            let gap = max(1, (size.width - count * barWidth) / (count - 1))
            let width = min(barWidth, (size.width - gap * (count - 1)) / count)
            for (index, value) in history.levels.enumerated() {
                let height = LevelHistory.height(value)
                let rect = CGRect(x: Double(index) * (width + gap), y: (size.height - height) / 2, width: width, height: height)
                context.fill(Capsule().path(in: rect), with: .color(StateColor.ok.opacity(LevelHistory.opacity(at: index))))
            }
        }
        .frame(maxWidth: .infinity, minHeight: LevelHistory.maxHeight, maxHeight: LevelHistory.maxHeight)
        .onChange(of: level, initial: true) { _, new in latest = new }
        .task {
            while !Task.isCancelled {
                history.sample(latest)
                try? await Task.sleep(for: .seconds(LevelHistory.sampleSeconds))
            }
        }
        .accessibilityHidden(true)
    }
}

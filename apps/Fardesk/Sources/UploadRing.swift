import FardeskStore
import SwiftUI

/// The upload of a message's files, as a ring on its picture with Cancel in the middle (chat feel spec 5.2, #165). It
/// pops in from 0.8 with the state preset and fills from the value it shows over 0.2 s (`Motion.progress`), so quick
/// steps never jump. Until URLSession counted the first bytes the value is unknown and a short arc turns; once the
/// total is known that same arc runs on to the top and grows or shrinks to the share sent (`UploadRingFace`). The
/// numbers are the bytes the system sent (`UploadProgress`); nothing is made up. It is there only while the files go
/// up: once they are stored the text goes, and that cannot be cancelled.
struct UploadRing: View {
    @Environment(AppModel.self) private var model
    let messageID: UUID
    @ScaledMetric(relativeTo: .body) private var size: CGFloat = 44

    var body: some View {
        let transfer = model.uploads.transfer(messageID)
        ZStack {
            if let transfer {
                ring(transfer.fraction)
                    .transition(.scale(scale: 0.8).combined(with: .opacity))
            }
        }
        .animation(Motion.state, value: transfer != nil)
    }

    private func ring(_ fraction: Double?) -> some View {
        ZStack {
            Circle().fill(.black.opacity(0.55))
            Circle().stroke(.white.opacity(0.3), lineWidth: 3).padding(4)
            RingArc(fraction: fraction).padding(4)
            Button { model.cancelUpload(messageID) } label: {
                Image(systemName: "xmark").font(.callout.weight(.bold)).foregroundStyle(.white)
                    .frame(width: size, height: size)
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(fraction.map { "Cancel upload, \(Int($0 * 100)) percent sent" } ?? "Cancel upload")
            .accessibilityIdentifier("upload-cancel")
        }
        .frame(width: size, height: size)
    }
}

/// The ring's one arc (`UploadRingFace`): it turns while the total is unknown and stands still on the top once it is
/// known, so the timeline draws frames only while it turns. Its length moves with `Motion.progress` from the length
/// drawn now; the arc is one view from the first frame, so it never starts again from nothing.
private struct RingArc: View {
    let fraction: Double?
    @State private var face: UploadRingFace
    /// Set when the arc reached the top, so the timeline is asked again and stops.
    @State private var stopped = false

    init(fraction: Double?) {
        self.fraction = fraction
        _face = State(initialValue: UploadRingFace(fraction: fraction, at: Self.now))
    }

    private static var now: TimeInterval { Date.now.timeIntervalSinceReferenceDate }

    var body: some View {
        TimelineView(Motion.loopFrames(paused: stopped || !face.turns(at: Self.now))) { context in
            Circle()
                .trim(from: 0, to: face.fill)
                .stroke(.white, style: StrokeStyle(lineWidth: 3, lineCap: .round))
                .rotationEffect(.degrees(face.angle(at: context.date.timeIntervalSinceReferenceDate) - 90))
        }
        .animation(Motion.progress, value: face.fill)
        .onChange(of: fraction) { _, new in face.update(fraction: new, at: Self.now) }
        .task(id: face.stopsAt) {
            stopped = false
            guard let stop = face.stopsAt else { return }
            try? await Task.sleep(for: .seconds(max(0, stop - Self.now)))
            if !Task.isCancelled { stopped = true }
        }
    }
}

/// The red "!" beside a bubble that failed for good (spec 6.3 rule 10): 24 pt, built only when a message failed.
struct FailureBadge: View {
    var body: some View {
        Image(systemName: "exclamationmark.circle.fill")
            .font(.system(size: 24))
            .foregroundStyle(.white, StateColor.broken)
            .accessibilityLabel(DeliveryFooter.notSent)
            .accessibilityIdentifier("failure-badge")
    }
}

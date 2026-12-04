import FardeskModels
import FardeskStore
import SwiftUI

/// One picture under a message: a rounded thumbnail (aspect fit, at most 160 pt high) that opens full screen on tap.
/// It owns its loading state, so the feed row around it stays cheap.
struct AttachmentThumbnail: View {
    static let maxHeight = 160.0
    private static let cornerRadius = 14.0

    enum Phase {
        case loading
        case ready(CGImage)
        case failed

        var image: CGImage? { if case .ready(let image) = self { image } else { nil } }
        var hasFailed: Bool { if case .failed = self { true } else { false } }
    }

    @Environment(AppModel.self) private var model
    @Environment(\.scenePhase) private var scenePhase
    let source: AttachmentImageSource
    let name: String
    /// Size and blur from the machine (feature "picture-preview"): the thumbnail reserves its size at once and shows
    /// the blur until the picture is there. Nil from an older daemon: the placeholder of before.
    let picture: PictureFacts?
    @State private var phase: Phase
    @State private var blur: CGImage?
    /// False while the thumbnail is scrolled out of sight: a measured picture loads only in sight and lets go out of it.
    @State private var inSight = true
    @State private var showsFull = false
    /// Counts the loads asked for: a new number starts a new load.
    @State private var attempt = 0

    /// A load that fails is tried again by itself this often, each time after a longer pause.
    private static let automaticRetries = 2
    private static let retryPause: Duration = .seconds(2)

    private struct LoadID: Hashable {
        let key: String
        let attempt: Int
        let inSight: Bool
    }

    /// A picture already in memory is there in the first frame, and so is a blur decoded before.
    init(source: AttachmentImageSource, name: String, picture: PictureFacts? = nil) {
        self.source = source
        self.name = name
        self.picture = picture
        _phase = State(initialValue: AttachmentPictures.shared.cached(source.key).map(Phase.ready) ?? .loading)
        _blur = State(initialValue: picture?.blur.flatMap(PictureBlurs.shared.cached))
    }

    var body: some View {
        content
            .clipShape(.rect(cornerRadius: Self.cornerRadius))
            .task(id: LoadID(key: source.key, attempt: attempt, inSight: inSight)) { await load() }
            // Leaving the app cuts a load that was under way: coming back loads it again instead of calling it gone.
            .onChange(of: scenePhase) { _, now in
                if now == .active, case .failed = phase { attempt += 1 }
            }
            .sheet(isPresented: $showsFull) {
                if case .ready(let image) = phase { AttachmentFullScreen(image: image, name: name) }
            }
    }

    @ViewBuilder private var content: some View {
        if let picture {
            reserved(picture)
        } else {
            unmeasured
        }
    }

    /// The measured picture: its exact size from the first frame, the blur under it, a 0.2 s fade to the picture.
    private func reserved(_ picture: PictureFacts) -> some View {
        Button {
            if phase.hasFailed { attempt += 1 } else if phase.image != nil { showsFull = true }
        } label: {
            ReservedPicture(picture: picture, blur: blur, image: phase.image, failed: phase.hasFailed, maxHeight: Self.maxHeight)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(phase.hasFailed ? "Could not load the picture \(name). Tap to try again." : "Picture \(name)")
        .accessibilityHint(phase.image == nil ? "" : "Opens it full screen")
        .accessibilityIdentifier(phase.hasFailed ? "attachment-retry" : phase.image == nil ? "attachment-blur" : "attachment-thumbnail")
        .task(id: picture.blur) { await loadBlur(picture.blur) }
        .onScrollVisibilityChange(threshold: 0.01) { inSight = $0 }
    }

    @ViewBuilder private var unmeasured: some View {
        switch phase {
        case .loading:
            placeholder { Spinner() }
                .accessibilityLabel("Loading picture \(name)")
        case .ready(let image):
            Button { showsFull = true } label: {
                Image(decorative: image, scale: 1)
                    .resizable()
                    .scaledToFit()
                    .frame(maxHeight: Self.maxHeight)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Picture \(name)")
            .accessibilityHint("Opens it full screen")
            .accessibilityIdentifier("attachment-thumbnail")
        case .failed:
            Button { attempt += 1 } label: {
                placeholder { Text("Could not load the picture. Tap to try again.").font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center).padding(8) }
            }
            .buttonStyle(.plain)
            .accessibilityIdentifier("attachment-retry")
        }
    }

    private func placeholder<Inside: View>(@ViewBuilder _ inside: () -> Inside) -> some View {
        inside()
            .frame(width: Self.maxHeight, height: Self.maxHeight * 0.75)
            .background(.secondary.opacity(0.12))
    }

    private func loadBlur(_ string: String?) async {
        guard blur == nil, let string else { return }
        blur = await PictureBlurs.shared.image(string)
    }

    private func load() async {
        // A measured picture out of sight lets its pixels go (the caches keep what they keep) and loads nothing.
        if picture != nil, !inSight {
            if phase.image != nil { phase = .loading }
            return
        }
        if let cached = AttachmentPictures.shared.cached(source.key) {
            phase = .ready(cached)
            return
        }
        phase = .loading
        do {
            phase = .ready(try await source.image(model: model))
        } catch is CancellationError {
            return
        } catch {
            await retryOrFail()
        }
    }

    /// One failed load says little on a phone (the app was left, the network changed): it is tried again a few
    /// times by itself; only then the row says so and offers the tap.
    private func retryOrFail() async {
        guard attempt < Self.automaticRetries else {
            phase = .failed
            return
        }
        try? await Task.sleep(for: Self.retryPause * (attempt + 1))
        if !Task.isCancelled { attempt += 1 }
    }
}

/// The picture on its own, scaled to the screen, with a Done button.
private struct AttachmentFullScreen: View {
    let image: CGImage
    let name: String

    var body: some View {
        NavigationStack {
            Image(decorative: image, scale: 1)
                .resizable()
                .scaledToFit()
                .padding()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .accessibilityLabel("Picture \(name)")
                .doneSheetBar(name, doneID: "attachment-done")
        }
    }
}

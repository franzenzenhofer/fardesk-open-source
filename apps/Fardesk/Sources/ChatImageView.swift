import FardeskStore
import SwiftUI

/// A chat's own image, filling its frame. It draws from memory on the first frame when it can; otherwise it draws
/// `placeholder` and swaps in the image once the cache has loaded it. Fetches go through the model, once per hash.
struct ChatImageView<Placeholder: View>: View {
    @Environment(AppModel.self) private var model
    let key: ChatImageKey
    @ViewBuilder let placeholder: () -> Placeholder
    /// The picture together with the key it was loaded for: a picture of an older key is never shown for a newer one.
    @State private var loaded: (key: ChatImageKey, image: CGImage)?

    var body: some View {
        picture
            .task(id: key) { await load() }
    }

    @ViewBuilder
    private var picture: some View {
        if let image = ChatImageCache.shared.cached(key) ?? loaded.flatMap({ $0.key == key ? $0.image : nil }) {
            Image(decorative: image, scale: 1)
                .resizable()
                .scaledToFill()
        } else {
            placeholder()
        }
    }

    private func load() async {
        let requested = key
        let model = model
        let image = await ChatImageCache.shared.image(for: requested) { await model.imageData(requested.ref) }
        guard !Task.isCancelled, let image else { return }
        loaded = (requested, image)
    }
}

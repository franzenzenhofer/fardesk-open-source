import FardeskStore
import SwiftUI

/// The place above the reply field for a quote (row 4.1) or the message being edited (row 4.4): it shows the chat's
/// `ComposerBanner` with a close button. Those rows only set the banner in the draft store; it slides up from the field
/// and settles with the confirm preset (`settlesComposerBanner`). No banner takes no room.
struct ComposerBannerSlot: View {
    @Environment(AppModel.self) private var model
    let key: DraftKey

    var body: some View {
        if let banner = model.drafts.banner(key) {
            row(banner).transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }

    private func row(_ banner: ComposerBanner) -> some View {
        HStack(spacing: 10) {
            Image(systemName: banner.symbol).font(.body).foregroundStyle(.secondary)
            VStack(alignment: .leading, spacing: 2) {
                Text(banner.title).font(.footnote.weight(.semibold))
                Text(banner.line).font(.footnote).foregroundStyle(.secondary).lineLimit(1)
            }
            Spacer(minLength: 0)
            Button("Close \(banner.title.lowercased())", systemImage: "xmark.circle.fill") { model.drafts.setBanner(nil, for: key) }
                .labelStyle(.iconOnly)
                .font(.title3)
                .foregroundStyle(.secondary)
                .buttonStyle(.plain)
                .frame(minWidth: Metrics.touchTarget, minHeight: Metrics.touchTarget)
                .contentShape(.rect)
                .accessibilityIdentifier("composer-banner-close")
        }
        .padding(.leading, 12)
        .background(.secondary.opacity(0.08), in: .rect(cornerRadius: 12))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("composer-banner")
    }

    /// Debug launch argument `-FardeskComposerBanner quote` (or `edit`): every reply field shows a demo banner, for the
    /// screen check of the place before rows 4.1 and 4.4 fill it. Nil in a Release build.
    static var demo: ComposerBanner? {
        switch DebugFlags.composerBanner {
        case "quote"?: .quote(messageID: "demo", excerpt: "A message quoted for the screen check of the banner above the field")
        case "edit"?: .edit(messageID: "demo", excerpt: "A message being edited, for the screen check of the banner")
        default: nil
        }
    }
}

extension View {
    /// A banner above the reply field comes and goes with the confirm preset (chat feel spec 3.2), and the feed above the
    /// composer yields in the same movement. Set on the screen that holds both.
    func settlesComposerBanner(_ key: DraftKey, in model: AppModel) -> some View {
        animation(Motion.confirm, value: model.drafts.banner(key))
    }
}

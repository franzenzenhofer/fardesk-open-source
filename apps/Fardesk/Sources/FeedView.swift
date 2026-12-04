import FardeskModels
import FardeskStore
import SwiftUI

/// The one stream of a session: the conversation, the queued messages, what blocks the agent (permission, question,
/// dialog) and the latest notice, all in order.
///
/// The rows come from a `FeedRenderer` (round 12): it builds them from the feed and the outbox, the markdown parsed off
/// the main thread, and this view draws only its `render`. No render, no scroll view: the skeleton stands until the
/// first render is there, so the scroll view is created with real rows and opens on its end (`FeedScroll`).
struct FeedView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dynamicTypeSize) private var typeSize
    @Environment(\.legibilityWeight) private var legibilityWeight
    @Environment(\.displayScale) private var displayScale
    @Environment(\.fontResolutionContext) private var fontContext
    @Environment(\.font) private var defaultFont
    let ref: SessionRef
    /// This session's own feed: the renderer reads it, the views below only draw what it built.
    let box: FeedBox
    @State private var renderer = FeedRenderer()
    /// Holds the renders while the owner's hand is busy (keyboard, menu, drag, a row fading in), round 12 row 2.6.
    @State private var hand = FeedHand()
    /// The scroll view's place between two layouts; each render is handed to it right before it lands (row 2.7).
    @State private var memory = FeedScrollMemory()
    /// The chat's numbers (round 12): rows drawn, bubble on screen, event to row, scroll hitches. They only watch.
    @State private var measures = FeedMeasures()
    @State private var width = 0.0
    /// What rows are measured with, for the style it was read in (`FeedPartsProbe`); nil until the probe read it.
    @State private var measuring: (key: FeedPartsProbe.Key, measure: RowMeasure)?

    /// The style the rows are built in; it measures them once the probe read the fonts and parts of this style.
    private var style: FeedStyle {
        var style = FeedStyle(
            width: width, textSize: DynamicTypeSize.allCases.firstIndex(of: typeSize) ?? 0,
            boldText: legibilityWeight == .bold, displayScale: displayScale
        )
        if let measuring, measuring.key == FeedPartsProbe.Key(style) { style.measure = measuring.measure }
        return style
    }

    /// Nothing known yet and nothing started to say why: the first frame of a session never seen before. The composer
    /// tests hold it (`DebugFlags.holdsSkeleton`).
    private func showsSkeleton(_ render: FeedRender) -> Bool {
        DebugFlags.holdsSkeleton || (render.isBlank && (model.stepLogs[ref].map(\.isRunning) ?? true))
    }

    var body: some View {
        let _ = Breadcrumbs.mark("view FeedView")
        Group {
            if let render = renderer.render, !showsSkeleton(render) {
                FeedScroll(ref: ref, box: box, render: render, measures: measures, sizesCurrent: render.style == style, memory: memory)
            } else if model.isEmptyNewChat(ref) {
                // A chat that waits for its first message has nothing to load: it says so, where the feed will be.
                // (It showed loading rows without end: the machine has no such chat yet, so no rows ever came.)
                NewChatHintRow(ref: ref).padding(FeedMetrics.feedPadding)
                    .frame(maxWidth: .infinity, minHeight: 0, maxHeight: .infinity, alignment: .topLeading).clipped()
            } else {
                // `minHeight: 0`: without it the skeleton kept its own height (about 210 pt) when the keyboard and a
                // composer with pictures left less, and pushed the composer under the keyboard (#222).
                SkeletonRows().padding()
                    .frame(maxWidth: .infinity, minHeight: 0, maxHeight: .infinity, alignment: .topLeading).clipped()
            }
        }
        .environment(\.feedHand, hand)
        .keyboardHoldsFeed(hand)
        .onGeometryChange(for: Double.self) { Double($0.size.width) } action: { width = $0 }
        .background {
            let key = FeedPartsProbe.Key(style)
            FeedPartsProbe { read($0, for: key) }.id(key)
        }
        .onChange(of: style) { renderer.setStyle(style) }
        // A message just sent is on the rows in this update, not one hop later.
        .onChange(of: model.sendSignal) { renderer.refreshNow(.send) }
        .onChange(of: renderer.render?.version) { _, drawn in
            if let drawn { measures.feedChanged(box, drawn: drawn, model: model) }
        }
        .onAppear {
            let key = FeedPartsProbe.Key(style)
            if let known = FeedPartsProbe.known[key] { read(known, for: key) }
            measures.appeared(box)
            hand.renderer = renderer
            renderer.willLand = { [memory] new, shown in memory.willLand(new, over: shown) }
            renderer.start(style: style) { [box, model, ref] in
                FeedInput(
                    version: box.revision, feed: box.feed, pending: model.outbox.pending(for: ref), delivered: model.outbox.deliveredRows,
                    load: box.takeLoad()
                )
            }
        }
        .onDisappear {
            renderer.stop()
            measures.disappeared(box, model: model)
        }
    }

    /// The probe read the fonts and parts of style `key` from the real views: rows are measured with them from the
    /// next build on (the fonts resolved here, on the main actor, once per reading).
    private func read(_ reading: FeedProbe.Reading, for key: FeedPartsProbe.Key) {
        FeedPartsProbe.known[key] = reading
        let fonts = FeedFonts.fonts(in: fontContext, lines: reading.lines, defaultFont: defaultFont)
        let measure = RowMeasure(fonts: fonts, parts: reading.parts, displayScale: key.displayScale)
        guard measuring?.key != key || measuring?.measure != measure else { return }
        measuring = (key, measure)
    }
}

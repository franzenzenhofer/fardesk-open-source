@testable import FardeskStore
import Foundation

/// Renders and row frames for the anchor tests: rows 100 pt tall and 16 pt apart from the content's top on, unless
/// a row's height is given.
enum FeedAnchorFixtures {
    private typealias F = FeedRowFixtures

    /// Six rows: u0, a1, s2, u3, a4, s5.
    static let base = render(F.blocks(6))

    /// `blocks` built over `shown` (its unchanged rows kept), answering `load`, with the changes against `shown`.
    static func render(_ blocks: [FeedBlock], load: FeedLoadRequest = .samePlace(), over shown: FeedRender? = nil) -> FeedRender {
        var made = FeedItems.make(F.input(blocks), style: F.style, previous: shown) { _ in [] }
        made.load = load
        made.changes = FeedChanges(from: shown?.items, to: made.items)
        return made
    }

    /// The frames of `render`'s rows laid out one below the other.
    static func frames(of render: FeedRender, heights: [String: Double] = [:]) -> [String: RowFrame] {
        var frames: [String: RowFrame] = [:]
        var top = 16.0
        for item in render.items {
            let height = heights[item.id] ?? 100
            frames[item.id] = RowFrame(top: top, bottom: top + height)
            top += height + 16
        }
        return frames
    }

    /// `blocks` with the answer `id` given other words (a row that changes its look).
    static func changing(_ id: String, in blocks: [FeedBlock]) -> [FeedBlock] {
        blocks.map { $0.id == id ? .assistant(id: id, text: "Other, longer words now") : $0 }
    }

    static func screen(top: Double, bottom: Double, content: Double = 2000) -> FeedPinning.Viewport {
        FeedPinning.Viewport(offset: top, visibleBottom: bottom, contentHeight: content, containerHeight: bottom - top)
    }
}

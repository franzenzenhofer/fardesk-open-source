import Foundation

/// The pure core of the row builder: a `FeedInput` in, finished items out, reusing what did not change.
///
/// The reuse rule, per block, by id against the previous render: the same block keeps its content (its parsed markdown)
/// and its size and gets the new state; a block that is new or changed is built again, its markdown parsed through
/// `parse`, and measured. The style does not change content: in another style (width, text size, fonts) a row keeps
/// its content and is measured again, nothing is parsed.
/// The leading blocks no change touched since the previous render (`FeedBlockEdits`) are carried over without a look,
/// so a new row costs the same on a long feed as on a short one.
public enum FeedItems {
    /// The newest rows a first screen holds: this many blocks fill a tall window even when they are one-line rows
    /// (a first screen shorter than the window would sit at its top and jump down when the rest came). Only answers
    /// cost a parse, and those are bounded by `firstScreenCharacters`.
    public static let firstScreenBlocks = 40
    /// ... or this much answer text, whichever comes first: a few long answers fill it too, and bound the parse.
    public static let firstScreenCharacters = 6000

    /// The render of `input`, from block `start` on (a first screen starts later than 0).
    public static func make(
        _ input: FeedInput, style: FeedStyle, previous: FeedRender?, from start: Int = 0,
        parse: (String) -> [ParsedMarkdown]
    ) -> FeedRender {
        let began = ContinuousClock.now
        let carried = previous.map { unchangedRows($0, of: input, from: start) } ?? 0
        var rows: [FeedItem] = []
        rows.reserveCapacity(input.blocks.count - start)
        let remeasure = previous.map { $0.style != style } ?? false
        if let previous, carried > 0 {
            rows += previous.rows[..<carried]
            if remeasure {
                for index in rows.indices { rows[index] = rows[index].measured(in: style) }
            }
        }
        var reuse = FeedRowLookup(previous?.rows ?? [], from: carried)
        for block in input.blocks[(start + carried)...] {
            if let found = reuse.item(block.id), found.block == block {
                rows.append(remeasure ? found.measured(in: style) : found)
            } else {
                rows.append(FeedItem(block: block, style: style, parse: parse))
            }
        }
        let isFirstScreen = start > 0
        return FeedRender(
            version: input.version, style: style, items: arrange(rows, input.outbox.placement, unanchoredAtEnd: !isFirstScreen),
            canLoadMore: input.canLoadMore && !isFirstScreen, hasActivities: input.hasActivities, isFirstScreen: isFirstScreen,
            outbox: input.outbox, requests: input.requests, buildMilliseconds: milliseconds(since: began), rows: rows, edits: input.edits
        )
    }

    /// The same rows with other outbox facts: messages in flight placed again. No block is built, nothing is parsed, so
    /// this is safe on the main actor in the turn of a send. A row's own state comes from its block, so the rows stay.
    public static func restate(_ render: FeedRender, outbox: FeedInput.OutboxFacts) -> FeedRender {
        let began = ContinuousClock.now
        let rows = render.rows
        return FeedRender(
            version: render.version, style: render.style,
            items: arrange(rows, outbox.placement, unanchoredAtEnd: !render.isFirstScreen),
            canLoadMore: render.canLoadMore, hasActivities: render.hasActivities, isFirstScreen: render.isFirstScreen,
            outbox: outbox, requests: render.requests, buildMilliseconds: milliseconds(since: began), rows: rows, edits: render.edits
        )
    }

    /// The most blocks a change may rebuild and still be built on the main actor (`buildsDirectly`): a streamed row
    /// rebuilds the block before it and its own, a burst a few more.
    public static let directBlocks = 8

    /// True when the render of `input` can be made from `previous` at once on the main actor: the change rebuilds at
    /// most `directBlocks` blocks and parses nothing (no answer among them, or only answers `previous` holds as they
    /// are). A tool step, a status line, an own message or a request card qualifies; a new or growing answer does not.
    /// `previous` must be a whole render (not a first screen) of the same feed, or every block counts as rebuilt.
    public static func buildsDirectly(_ input: FeedInput, from previous: FeedRender) -> Bool {
        let carried = unchangedRows(previous, of: input, from: 0)
        guard input.blocks.count - carried <= directBlocks else { return false }
        var lookup = FeedRowLookup(previous.rows, from: carried)
        return input.blocks[carried...].allSatisfy { block in
            let kept = lookup.item(block.id)
            guard case .assistant = block else { return true }
            return kept?.block == block
        }
    }

    /// Where a first screen starts: the newest `firstScreenBlocks` blocks, or fewer when their answers already hold
    /// `firstScreenCharacters` of text.
    public static func firstScreenStart(of blocks: [FeedBlock]) -> Int {
        var start = blocks.endIndex
        var characters = 0
        while start > blocks.startIndex, blocks.endIndex - start < firstScreenBlocks, characters < firstScreenCharacters {
            start -= 1
            if case .assistant(_, let text) = blocks[start] { characters += text.utf8.count }
        }
        return start
    }

    /// An answer part of a first screen that fills a phone window, or this many rows: a screen cut short to stay within
    /// the parse budget is only shown when it holds that much, else it would sit at the top and jump down.
    static let filledScreenCharacters = firstScreenCharacters / 4
    static let filledScreenBlocks = firstScreenBlocks / 2

    /// Where the screen that may be built on the main actor starts: the first screen, cut before the answer that would
    /// take the text still to parse (`needsParse`) over `firstScreenCharacters`. Nil when what is left below that answer
    /// does not fill a window: the whole screen is then built in the background.
    static func startBuiltAtOnce(of blocks: [FeedBlock], needsParse: (String) -> Bool) -> Int? {
        let whole = firstScreenStart(of: blocks)
        var start = blocks.endIndex
        var toParse = 0
        var shown = 0
        while start > whole {
            if case .assistant(_, let text) = blocks[start - 1] {
                if needsParse(text) {
                    toParse += text.utf8.count
                    if toParse > firstScreenCharacters {
                        let filled = shown >= filledScreenCharacters || blocks.endIndex - start >= filledScreenBlocks
                        return filled ? start : nil
                    }
                }
                shown += text.utf8.count
            }
            start -= 1
        }
        return start
    }

    /// How many leading rows of `previous` are rows of `input`'s blocks as they are: none when either is a first screen.
    private static func unchangedRows(_ previous: FeedRender, of input: FeedInput, from start: Int) -> Int {
        guard start == 0, !previous.isFirstScreen else { return 0 }
        return min(input.edits.unchangedBlocks(since: previous.edits), previous.rows.count, input.blocks.count)
    }

    /// The block rows with the messages in flight where `PendingPlacement` puts them. A message placed before a block
    /// these rows do not hold goes to the end (its block is newer than the rows), or is left out of a first screen (its
    /// block is older than the screen).
    static func arrange(_ rows: [FeedItem], _ placement: PendingPlacement, unanchoredAtEnd: Bool) -> [FeedItem] {
        guard !placement.before.isEmpty || !placement.atEnd.isEmpty else { return rows }
        var items: [FeedItem] = []
        items.reserveCapacity(rows.count + placement.atEnd.count + placement.before.count)
        var unplaced = placement.before
        for row in rows {
            if !unplaced.isEmpty, let before = unplaced.removeValue(forKey: row.id) {
                items += before.map(FeedItem.init(pending:))
            }
            items.append(row)
        }
        if unanchoredAtEnd {
            items += unplaced.values.joined().sorted { $0.createdAt < $1.createdAt }.map(FeedItem.init(pending:))
        }
        return items + placement.atEnd.map(FeedItem.init(pending:))
    }

    private static func milliseconds(since began: ContinuousClock.Instant) -> Double {
        let took = began.duration(to: .now)
        return Double(took.components.seconds) * 1000 + Double(took.components.attoseconds) / 1e15
    }
}

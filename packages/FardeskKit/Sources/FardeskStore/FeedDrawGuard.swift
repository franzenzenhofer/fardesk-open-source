/// Debug builds only: a feed row draws from its `FeedItem` alone and never reads storage while it is drawn. The row
/// views build their body inside `drawing`; the read paths of the feed (`FeedBox.feed`) and of the outbox call
/// `reading`, which asserts that no row is being drawn. Release builds keep neither the flag nor the check.
///
/// The flag is a task-local value: it holds for the code that runs inside `drawing` and for nothing that runs next to it
/// on another thread or task.
public enum FeedDrawGuard {
    #if DEBUG
    @TaskLocal static var isDrawing = false
    #else
    static var isDrawing: Bool { false }
    #endif

    /// Runs `draw` (the body of a row view) with the flag set.
    public static func drawing<Result>(_ draw: () -> Result) -> Result {
        #if DEBUG
        $isDrawing.withValue(true, operation: draw)
        #else
        draw()
        #endif
    }

    /// A read path of storage: in a Debug build it stops right here when a row reads `what` while it is drawn.
    static func reading(_ what: @autoclosure () -> String) {
        assert(!isDrawing, "a feed row read \(what()) while it was drawn: rows draw from their FeedItem alone")
    }
}

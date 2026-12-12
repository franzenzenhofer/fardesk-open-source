/// The time iOS grants the app when it goes to the background, ended exactly once (#344): by the work when it is done,
/// or by the system's expiration handler when the time runs out first. A grant that is not ended in its expiration
/// handler gets the app killed instead of suspended.
@MainActor
public final class BackgroundGrant {
    private var end: (@MainActor () -> Void)?

    public init() {}

    /// True from `started` until it was ended.
    public var isOpen: Bool { end != nil }

    /// The grant began; `ending` gives it back to the system.
    public func started(ending: @escaping @MainActor () -> Void) {
        end = ending
    }

    /// Gives the grant back; a second call (the other of work and expiration) does nothing.
    public func finish() {
        let ending = end
        end = nil
        ending?()
    }
}

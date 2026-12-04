import Foundation

/// A notification action (Allow, Reply) that waits for the unlock. Memory only, never written to disk; a second action
/// replaces the first; it is dropped after two minutes.
public struct HeldAction: Equatable, Sendable {
    public static let lifetimeSeconds = 120

    public private(set) var action: PushAction?
    private var heldAt: Duration?

    public init() {}

    public mutating func hold(_ action: PushAction, at now: Duration) {
        self.action = action
        heldAt = now
    }

    /// The held action when it is still fresh; either way the slot is empty afterwards.
    public mutating func take(at now: Duration) -> PushAction? {
        defer { action = nil; heldAt = nil }
        guard let action, let heldAt else { return nil }
        let age = now - heldAt
        return age >= .zero && age < .seconds(Self.lifetimeSeconds) ? action : nil
    }
}

extension PushAction {
    /// The action that asks for the unlock first when the lock is on; Deny, Open and the wipe never wait.
    public var lockedAction: LockedAction? {
        switch self {
        case .decide(.allow, _): .allow
        case .reply: .send
        case .answer: .answer
        default: nil
        }
    }
}

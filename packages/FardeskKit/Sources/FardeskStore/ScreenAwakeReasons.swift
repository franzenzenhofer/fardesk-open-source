import Foundation

/// Why the phone's screen must stay on (#447). Each reason is claimed and released on its own; the screen stays awake
/// while any reason is held, so a dictation that ends does not switch the screen off under a chat that still works.
public struct ScreenAwakeReasons: Equatable, Sendable {
    public enum Reason: String, Sendable, CaseIterable {
        /// The owner is dictating into a chat.
        case dictation
        /// The open chat is working.
        case workingChat
    }

    private var held: Set<Reason> = []

    public init() {}

    public var staysAwake: Bool { !held.isEmpty }

    public func isHeld(_ reason: Reason) -> Bool { held.contains(reason) }

    public mutating func claim(_ reason: Reason) { held.insert(reason) }

    public mutating func release(_ reason: Reason) { held.remove(reason) }

    public mutating func set(_ reason: Reason, held isHeld: Bool) {
        if isHeld { claim(reason) } else { release(reason) }
    }
}

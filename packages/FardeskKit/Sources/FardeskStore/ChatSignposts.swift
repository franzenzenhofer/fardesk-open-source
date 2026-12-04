import Darwin
import Foundation
import os

/// The chat's signposts for Instruments (round 12 row 1.1): one subsystem (the app's bundle id) and the category
/// "chat", with an interval per thing the owner feels. When nobody records, the signposter is not enabled and `begin`
/// returns before it does anything, so the calls cost nothing in normal use.
@MainActor
public enum ChatSignposts {
    public enum Interval: Sendable, CaseIterable {
        /// Tap on a list row until the first rows of the feed are drawn.
        case chatOpen
        /// Tap on Send until the own bubble is on screen.
        case send
        /// A streamed row arrives in the app until the feed has drawn it.
        case eventToRow
        /// The owner's scroll, from the first finger phase until it rests.
        case scroll
        /// One build of the feed's rows (`FeedRenderer`), from its start until its render is there.
        case build

        var name: StaticString {
            switch self {
            case .chatOpen: "chat open"
            case .send: "send"
            case .eventToRow: "event to row"
            case .scroll: "scroll"
            case .build: "row build"
            }
        }
    }

    public static let category = "chat"
    private static let signposter = OSSignposter(subsystem: Bundle.main.bundleIdentifier ?? "fardesk", category: category)
    private static var running: [Interval: OSSignpostIntervalState] = [:]

    /// Starts `interval`; one that was still running ends first.
    public static func begin(_ interval: Interval) {
        end(interval)
        guard signposter.isEnabled else { return }
        running[interval] = signposter.beginInterval(interval.name, id: signposter.makeSignpostID())
    }

    /// Starts `interval` only when it is not running: "event to row" counts from the oldest row not drawn yet.
    public static func beginUnlessRunning(_ interval: Interval) {
        guard running[interval] == nil else { return }
        begin(interval)
    }

    public static func end(_ interval: Interval) {
        guard let state = running.removeValue(forKey: interval) else { return }
        signposter.endInterval(interval.name, state)
    }
}

/// The app's physical memory footprint, the number Xcode's memory gauge and the system's memory limit use.
public enum MemoryFootprint {
    /// Megabytes (2^20 bytes), or nil when the kernel does not answer.
    public static func megabytes() -> Double? {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<integer_t>.size)
        let result = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) {
                task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count)
            }
        }
        guard result == KERN_SUCCESS else { return nil }
        return Double(info.phys_footprint) / 1_048_576
    }
}

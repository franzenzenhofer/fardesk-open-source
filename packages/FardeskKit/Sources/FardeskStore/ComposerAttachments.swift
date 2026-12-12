import Foundation

/// The pictures and files the composer holds, at most `ComposerFileRules.maxAttachments` together (#417). Every way in
/// (camera, photo library, files, a restored draft, a send that failed) goes through here, and the budget is decided at
/// that moment, on what the composer holds then: two imports that started with one free slot cannot both land.
/// Generic so the app's picture and file types stay in the app; the decisions are tested here.
public struct ComposerAttachments<Picture: Identifiable & Sendable, File: Identifiable & Sendable>: Sendable
where Picture.ID == UUID, File.ID == UUID {
    public private(set) var pictures: [Picture]
    public private(set) var files: [File]

    public init(pictures: [Picture] = [], files: [File] = []) {
        self.pictures = pictures
        self.files = files
    }

    public var count: Int { pictures.count + files.count }
    public var isEmpty: Bool { count == 0 }
    public var remainingSlots: Int { ComposerFileRules.remainingSlots(images: pictures.count, files: files.count) }
    /// Pictures first, then files: the order they are sent in.
    public var ids: [UUID] { pictures.map(\.id) + files.map(\.id) }

    /// Adds what fits now, in order; the result is how many did not fit.
    public mutating func add(pictures new: [Picture]) -> Int {
        let admitted = ComposerFileRules.admit(new, heldCount: count)
        pictures += admitted.accepted
        return admitted.dropped
    }

    public mutating func add(files new: [File]) -> Int {
        let admitted = ComposerFileRules.admit(new, heldCount: count)
        files += admitted.accepted
        return admitted.dropped
    }

    public mutating func remove(_ id: UUID) {
        pictures.removeAll { $0.id == id }
        files.removeAll { $0.id == id }
    }

    /// Keeps only the items whose id is in `ids` (the field moves to another chat's draft).
    public mutating func keepOnly(_ ids: Set<UUID>) {
        pictures.removeAll { !ids.contains($0.id) }
        files.removeAll { !ids.contains($0.id) }
    }

    /// Empties the composer and hands over what it held (Send was tapped).
    public mutating func takeAll() -> Self {
        defer { self = Self() }
        return self
    }

    /// A send that failed comes back first (#328), what was added since after it. The failed message's items are never
    /// dropped: it held at most ten. When both together are more than ten, the newest additions are the ones not kept:
    /// they are still where they came from (Photos, Files), while the failed message exists only here. The result is
    /// how many newer items were not kept, for the line that says so.
    public mutating func restoreFailed(_ failed: Self) -> Int {
        var merged = failed
        let dropped = merged.add(pictures: pictures) + merged.add(files: files)
        self = merged
        return dropped
    }

    /// A draft read back from disk (`restored`) joins what the field holds now: the draft's items first, then items
    /// added while it was read. An item the field showed when the restore began (`shownAtStart`) and no longer holds was
    /// removed by the user meanwhile: it does not come back. The result is how many items did not fit.
    public mutating func mergeRestored(_ restored: Self, shownAtStart: Set<UUID>) -> Int {
        let held = Set(ids)
        let removedMeanwhile = shownAtStart.subtracting(held)
        let fromDraft = Set(restored.ids)
        var merged = Self()
        // A draft from before the budget was kept here can hold more than ten: it goes through the budget too.
        let dropped = merged.add(pictures: restored.pictures.filter { !removedMeanwhile.contains($0.id) })
            + merged.add(files: restored.files.filter { !removedMeanwhile.contains($0.id) })
            + merged.add(pictures: pictures.filter { !fromDraft.contains($0.id) })
            + merged.add(files: files.filter { !fromDraft.contains($0.id) })
        self = merged
        return dropped
    }
}

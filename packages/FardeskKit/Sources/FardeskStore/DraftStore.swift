import Foundation
import Observation

/// The composer's unsent text, pictures and files per chat (chat feel spec 3.2, checklist 13): kept in memory while the
/// app runs and on disk (`DraftFolder`) so a restart keeps them. The composer hands over what it holds on every change;
/// the disk is written after a pause in typing (`writeDelay`), at once when the chat is left or the app goes to the
/// background (`flush`), and at once when a draft is cleared. A message the outbox took is no draft any more.
@MainActor
@Observable
public final class DraftStore {
    /// 64 MB for every draft together. One composer holds at most 10 attachments of up to 20 MB (`ComposerFileRules`),
    /// a picture is about 0.5 to 1.5 MB after the composer's downscale: the limit keeps a few drafts with big files or
    /// dozens with pictures, and stays small next to what the app's offline cache may take. Past it, the oldest go first.
    public static let byteLimit = 64_000_000
    /// How long typing may pause before the draft is written.
    public static let writeDelay: TimeInterval = 1

    @ObservationIgnored public let writer: DraftWriter
    @ObservationIgnored private var index = DraftIndex()
    /// The bytes of the files the index names that were handed over or read in this run.
    @ObservationIgnored private var fileBytes: [UUID: Data] = [:]
    @ObservationIgnored private let limit: Int
    @ObservationIgnored private let delay: TimeInterval
    @ObservationIgnored private var scheduled: Task<Void, Never>?
    /// Counts the wipes: a disk read that started before one is dropped.
    @ObservationIgnored private var generation = 0
    @ObservationIgnored private var loading = false
    @ObservationIgnored private var isLoaded = false
    /// A write that came before `load` finished: it is made right after.
    @ObservationIgnored private var writeWaits = false
    /// What changed in this run before the saved index was read: the saved index does not bring it back.
    @ObservationIgnored private var touched: Set<DraftKey> = []
    @ObservationIgnored private var forgottenMachines: Set<UUID> = []
    /// The banner above each composer (a quote, an edit); it lives while the app runs and goes with the draft.
    public private(set) var banners: [DraftKey: ComposerBanner] = [:]
    /// The pictures, files and recordings the size limit left out of a draft (#532): the composer warns about them.
    private(set) var omitted: [DraftKey: [DraftFileRecord]] = [:]
    /// Counts the texts put into each composer from elsewhere (`setText`): a composer on screen follows it. Never reset,
    /// so a count a composer saw is never seen again.
    public private(set) var fills: [DraftKey: Int] = [:]
    @ObservationIgnored private var focusRequests: Set<DraftKey> = []

    public init(
        files: (any DraftFiles)?, limit: Int = DraftStore.byteLimit, delay: TimeInterval = DraftStore.writeDelay,
        onFailure: @escaping @Sendable (String, any Error) -> Void = { _, _ in }
    ) {
        writer = DraftWriter(files: files, noun: "drafts", onFailure: onFailure)
        self.limit = limit
        self.delay = delay
    }

    // MARK: Reading

    /// Whether the chat has a draft: one lookup, no disk.
    public func hasDraft(_ key: DraftKey) -> Bool { index.contains(key) }

    /// The draft's text, at once (the pictures and files come with `draft`).
    public func text(_ key: DraftKey) -> String { index.entry(key)?.text ?? "" }

    /// The ids of the pictures and files `draft` brings back, at once.
    public func fileIDs(_ key: DraftKey) -> [UUID] { index.entry(key)?.files.map(\.id) ?? [] }

    /// The whole draft; files kept from an earlier run are read off the main thread. A file that is gone is left out.
    public func draft(_ key: DraftKey) async -> ComposerDraft? {
        await restore(key)?.draft
    }

    /// The whole draft, and the kept files that could not be read back (gone from disk, unreadable): the composer names
    /// them (#414) instead of leaving them out without a word.
    public func restore(_ key: DraftKey) async -> RestoredDraft? {
        guard let entry = index.entry(key) else { return nil }
        let missing = entry.files.map(\.id).filter { fileBytes[$0] == nil }
        if !missing.isEmpty {
            let wipes = generation
            let found = await writer.read(missing)
            guard wipes == generation else { return nil }
            let held = index.fileIDs
            for (id, data) in found where held.contains(id) { fileBytes[id] = data }
        }
        guard let current = index.entry(key) else { return nil }
        let attachments = current.files.compactMap { record in fileBytes[record.id].map { DraftAttachment(record, data: $0) } }
        let unread = current.files.filter { fileBytes[$0.id] == nil }
        return RestoredDraft(draft: ComposerDraft(text: current.text, attachments: attachments), unreadable: unread)
    }

    public func banner(_ key: DraftKey) -> ComposerBanner? { banners[key] }

    /// The warning for a draft the size limit shortened (#532), naming what it did not keep; nil while all of it fits.
    public func omittedWarning(_ key: DraftKey) -> String? {
        DraftSizeWords.omitted(omitted[key] ?? [], limit: limit)
    }

    // MARK: Changing

    /// What the composer holds now. An empty composer has no draft. Unchanged content changes nothing (not its age).
    /// Voice recordings are kept only with `keepsAudio` ("Attach voice recording" is on, #415); without it none is written.
    /// It also reports the attachments of this draft the size limit left out (`omittedWarning`), in draft order.
    @discardableResult
    public func keep(
        _ held: ComposerDraft, for key: DraftKey, at now: Date = Date(), keepsAudio: Bool = false
    ) -> [DraftFileRecord] {
        var draft = held
        if !keepsAudio { draft.attachments.removeAll { $0.kind == .audio } }
        touched.insert(key)
        guard !draft.isEmpty else {
            omitted[key] = nil
            guard index.contains(key) else { return [] }
            index.remove(key)
            changed()
            return []
        }
        let entry = DraftEntry(key: key, text: draft.text, files: draft.attachments.map(\.record), updated: now)
        guard index.entry(key)?.holdsTheSame(as: entry) != true else {
            // The kept draft is exactly what the field holds, so nothing of it was left out any more.
            omitted[key] = nil
            return []
        }
        for attachment in draft.attachments { fileBytes[attachment.id] = attachment.data }
        index.put(entry)
        remember(index.trim(limit: limit), for: key)
        changed()
        return omitted[key] ?? []
    }

    /// What the size limit just took (#532): only the draft it shortened lost anything, so only that draft's warning
    /// is right. A draft it did not shorten keeps all of its files.
    private func remember(_ trim: DraftTrim?, for key: DraftKey) {
        let files = trim?.key == key ? trim?.files ?? [] : []
        omitted[key] = files.isEmpty ? nil : files
    }

    /// The draft and its banner go and the disk follows at once: the message was sent, or the chat is gone.
    public func clear(_ key: DraftKey) {
        touched.insert(key)
        banners[key] = nil
        omitted[key] = nil
        focusRequests.remove(key)
        guard index.contains(key) else { return }
        index.remove(key)
        changed(writeNow: true)
    }

    /// A card answer Send went through: only the draft contents it submitted leave, never a newer draft saved under the
    /// same key while the answer was in flight (#547). Compare what was submitted with what is stored now: a newer text
    /// replaces the submitted one and stays whole; only when the stored text is still the submitted one is it taken out,
    /// leaving any attachment added meanwhile. The banner is not touched: a newer quote stays for the view to keep.
    public func clearSubmitted(_ submitted: ComposerDraft, for key: DraftKey) {
        let words = submitted.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty, var entry = index.entry(key) else { return }
        guard entry.text.trimmingCharacters(in: .whitespacesAndNewlines) == words else { return }
        entry.files.removeAll { sent in submitted.attachments.contains { $0.id == sent.id } }
        touched.insert(key)
        if entry.files.isEmpty {
            index.remove(key)
        } else {
            entry.text = ""
            index.put(entry)
        }
        changed(writeNow: true)
    }

    /// The outbox took this draft's message: the draft leaves memory now and the disk only once `commit` says the message
    /// is on disk. Written in any other order, an app killed in between has lost the words from both (CXA-7).
    func clear(_ key: DraftKey, after commit: (@escaping @Sendable () -> Void) -> Void) {
        let hold = writer.hold()
        clear(key)
        commit { [writer] in writer.release(hold) }
    }

    /// A text put into a composer from elsewhere (the Coordinator asked to find something): it replaces the draft's text,
    /// its pictures and files stay, and it is written at once. A composer on screen takes it in place of its own text
    /// (`fills`), and the next composer that shows `key` takes the focus once (`takeFocusRequest`).
    public func setText(_ text: String, for key: DraftKey, at now: Date = Date()) {
        fill(key, text: text, adding: nil, at: now)
        focusRequests.insert(key)
    }

    /// A dictation that finished after its chat was left (#416): its words join the draft's text (after what is there
    /// now, so nothing typed since is replaced) and its recording joins the draft, in that draft only, written at once.
    /// No focus moves: the owner is elsewhere now.
    public func placeLateDictation(_ words: String, recording: DraftAttachment?, for key: DraftKey, at now: Date = Date()) {
        fill(key, text: DictationState.join(text(key), words), adding: recording, at: now)
    }

    private func fill(_ key: DraftKey, text: String, adding attachment: DraftAttachment?, at now: Date) {
        touched.insert(key)
        var entry = index.entry(key) ?? DraftEntry(key: key, text: "", files: [], updated: now)
        entry.text = text
        entry.updated = now
        if let attachment {
            fileBytes[attachment.id] = attachment.data
            entry.files.append(attachment.record)
        }
        if ComposerDraft(text: text).isEmpty, entry.files.isEmpty {
            index.remove(key)
            omitted[key] = nil
        } else {
            index.put(entry)
            remember(index.trim(limit: limit), for: key)
        }
        fills[key, default: 0] += 1
        changed(writeNow: true)
    }

    /// How often a text was put into the composer of `key` from elsewhere.
    public func fillCount(_ key: DraftKey) -> Int { fills[key] ?? 0 }

    /// True once after `setText`: the composer showing `key` takes the focus, so only Send is left to tap.
    public func takeFocusRequest(_ key: DraftKey) -> Bool {
        focusRequests.remove(key) != nil
    }

    /// The next composer that shows `key` takes the focus once, without a change of its text (Reply in a bubble's menu).
    /// A composer on screen hears it as a fill of the text it already has (`fillCount`) and takes the focus.
    public func requestFocus(for key: DraftKey) {
        fills[key, default: 0] += 1
        focusRequests.insert(key)
    }

    /// Shows a banner above the composer of `key`, or takes it away with nil.
    public func setBanner(_ banner: ComposerBanner?, for key: DraftKey) {
        banners[key] = banner
    }

    /// The draft goes along to the chat's new id.
    func move(_ from: DraftKey, to: DraftKey) {
        guard from != to else { return }
        touched.formUnion([from, to])
        banners[to] = banners.removeValue(forKey: from) ?? banners[to]
        omitted[to] = omitted.removeValue(forKey: from) ?? omitted[to]
        guard index.contains(from) else { return }
        index.move(from, to: to)
        changed(writeNow: true)
    }

    /// A forgotten machine: every draft of its chats goes, memory and disk.
    func removeAll(on machineID: UUID) {
        forgottenMachines.insert(machineID)
        banners = banners.filter { !$0.key.belongs(to: machineID) }
        omitted = omitted.filter { !$0.key.belongs(to: machineID) }
        index.removeAll { $0.belongs(to: machineID) }
        changed(writeNow: true)
    }

    /// Logout, remote wipe, factory reset: every draft goes, and the folder with it before this returns.
    func removeAll() {
        scheduled?.cancel()
        scheduled = nil
        generation += 1
        index = DraftIndex()
        fileBytes = [:]
        banners = [:]
        omitted = [:]
        focusRequests = []
        writer.wipe()
    }

    /// Writes a change that waits for its pause now (the chat is left, the app goes to the background).
    public func flush() {
        guard scheduled != nil else { return }
        writeNow()
    }

    /// Reads the drafts kept by an earlier run, once, off the main thread; call it when the app starts. Nothing is
    /// written before it ran (a write would drop the drafts it has not read yet); what this run changed meanwhile stays.
    public func load() async {
        guard !loading else { return }
        loading = true
        let wipes = generation
        let stored = await writer.loadIndex()
        defer {
            isLoaded = true
            if writeWaits { writeNow() }
        }
        guard let stored, wipes == generation else { return }
        for entry in stored.entries.values where !touched.contains(entry.key) && !index.contains(entry.key) {
            if case .chat(let machineID, _) = entry.key, forgottenMachines.contains(machineID) { continue }
            index.put(entry)
        }
    }

    private func changed(writeNow now: Bool = false) {
        let held = index.fileIDs
        fileBytes = fileBytes.filter { held.contains($0.key) }
        if now { return writeNow() }
        scheduled?.cancel()
        let delay = delay
        scheduled = Task { [weak self] in
            try? await Task.sleep(for: .seconds(delay))
            guard !Task.isCancelled else { return }
            self?.writeNow()
        }
    }

    private func writeNow() {
        scheduled?.cancel()
        scheduled = nil
        writeWaits = !isLoaded
        guard isLoaded else { return }
        writer.save(index, bytes: fileBytes)
    }
}

extension DraftAttachment {
    init(_ record: DraftFileRecord, data: Data) {
        self.init(id: record.id, kind: record.kind, name: record.name, mediaType: record.mediaType, data: data)
    }
}

/// A draft read back (`DraftStore.restore`): what came back, and the kept files that could not be read.
public struct RestoredDraft: Equatable, Sendable {
    public let draft: ComposerDraft
    public let unreadable: [DraftFileRecord]
}

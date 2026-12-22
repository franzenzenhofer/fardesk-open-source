import FardeskClient
import FardeskModels
import Foundation

extension AppModel {
    /// Runs one call against a machine. A failure goes through `handleFailure` (a revoked token
    /// wipes everything, a cancelled call is silent) and the result is nil. With a session `notice` the
    /// failure is a line in that session's feed; without one a failure the user caused is an alert. Either carries Try
    /// again: `again` when given (a read whose answer the caller uses), else the same call once more (a change: what it
    /// changed reaches the screen through the machine's stream).
    func perform<Result>(
        on machineID: UUID,
        action: String,
        origin: CallOrigin = .user,
        notice: CallNotice = .none,
        again: (@MainActor () async -> Void)? = nil,
        _ call: @escaping (any FardeskService) async throws -> Result
    ) async -> Result? {
        let started = Date()
        let machine = machineName(machineID)
        let scope = notice.scope
        if notice.showsProgress, let scope { showNotice(.running(action, machine: machine), in: scope) }
        do {
            let result = try await call(service(forMachine: machineID))
            noteMachineAnswered(machineID)
            if notice.showsProgress, let scope {
                recordEvent("action", "\(action): done", machineID: machineID, since: started)
                showNotice(.succeeded(action, machine: machine), in: scope)
            }
            return result
        } catch {
            // Only a failure a surface shows gets its Try again (a background read shows none).
            let failure = scope == nil && origin == .background ? nil : failureContext(
                error, machineID: machineID, action: action, surface: scope == nil ? .alert : .notice, chat: notice.chat,
                retry: again ?? { [weak self] in _ = await self?.perform(on: machineID, action: action, origin: origin, notice: notice, call) })
            if let scope {
                recordEvent("action", "\(action): failed (\(error.telemetryCode))", machineID: machineID, since: started)
                showNotice(.failed(action, machine: machine, reason: ErrorText.detail(error), failure: failure), in: scope)
                if notice.alsoInList { showNotice(.failed(action, machine: machine, reason: ErrorText.detail(error), failure: failure), in: .list) }
            }
            handleFailure(error, machineID: machineID, action: action, origin: scope == nil ? origin : .background, failure: failure)
            return nil
        }
    }

    // MARK: Feed

    /// Shows the cached rows of a session at once, then folds the newest page from the machine into them. The request
    /// starts at once, next to the disk read (never after it), and the page is applied after the cached rows are in
    /// place. A chat already in memory is not read from disk again. Both changes are an open for the feed on screen
    /// (`FeedLoadRequest.open`): a page that adds at the end lands without animation; loading older rows is `.older`
    /// (`FeedStore.prepend`), a streamed row `.samePlace`.
    public func openSession(_ ref: SessionRef) async {
        let id = ref.sessionID
        let opened = Date()
        // What this open reads is for this machine as it is now; forgotten meanwhile, nothing of it is applied (#483).
        let askedFor = lifetime(of: ref.machineID)
        // A chat this app is creating has no rows to load until the machine has it; a failed one shows why in its feed.
        guard await chatExists(ref), lifetime(of: ref.machineID) == askedFor else { return }
        trimFeeds(opening: ref)
        let readAt = feedGeneration(ref)
        let inMemory = feeds.showsHistory(ref)
        async let restored: Void = inMemory ? () : restoreCachedFeed(ref)
        let limit = firstPageRows
        async let fetched = perform(
            on: ref.machineID, action: "load activity", origin: .background,
            { try await $0.activity(sessionID: id, before: nil, limit: limit) }
        )
        await restored
        guard lifetime(of: ref.machineID) == askedFor else { return }
        let hasCache = !feeds.feed(for: ref).activities.isEmpty
        if hasCache { recordEvent("session.open", "cache hit, content shown", machineID: ref.machineID, sessionID: id, since: opened) }
        // A chat this app just created is a normal, empty chat: no loading card ("Loaded 0 rows") in its feed.
        let quiet = hasCache || newChats[ref] != nil
        let step = quiet ? nil : beginStep(ref, "\(Self.loadingStepPrefix) \(limit) rows from \(machineName(ref.machineID))...")
        let answer = await fetched
        guard lifetime(of: ref.machineID) == askedFor else { return }
        guard let page = answer else {
            // A cancelled open (the screen went away or opened again) is no failure: the next open says what happens.
            guard let step else { return }
            if Task.isCancelled { return dropStep(ref, step) }
            let reason = "the machine did not answer"
            let failure = failureContext(
                failureId: nil, machineID: ref.machineID, action: "load the chat", surface: .step, chat: ref, reason: reason,
                retry: { [weak self] in await self?.openSession(ref) })
            failStep(ref, step, reason: reason, failure: failure)
            return
        }
        if let step { finishStep(ref, step, as: "Loaded \(page.items.count) rows") }
        stepLogs[ref]?.dropFailures(matching: Self.loadingStepPrefix)
        refreshFeed(with: page, of: ref, readAt: readAt, as: .open)
        recordEvent("session.open", hasCache ? "cache hit, refreshed" : "cache miss, content shown", machineID: ref.machineID, sessionID: id, since: opened)
    }

    public func detail(activityID: String, in ref: SessionRef) async -> ActivityDetail? {
        let id = ref.sessionID
        return await perform(on: ref.machineID, action: "load the details", notice: .failure(ref)) {
            try await $0.detail(sessionID: id, activityID: activityID)
        }
    }

    public func recentFolders(on machineID: UUID) async -> RecentFolders? {
        let answer = await perform(on: machineID, action: "list the recent folders", again: { [weak self] in _ = await self?.recentFolders(on: machineID) }) {
            try await $0.recentFolders()
        }
        if let answer { recentFolderAnswers[machineID] = answer }
        return answer
    }

    /// What the machine last answered to `recentFolders`; nil before the first answer.
    public func cachedRecentFolders(on machineID: UUID) -> RecentFolders? {
        recentFolderAnswers[machineID]
    }

    // MARK: Session actions (true = the machine accepted it)

    @discardableResult
    public func send(_ text: String, to ref: SessionRef) async -> Bool {
        await send(OutgoingMessage(text: text), to: ref)
    }

    /// Uploads the attachments to the session's machine, then sends the text with their ids.
    @discardableResult
    public func send(_ message: OutgoingMessage, to ref: SessionRef) async -> Bool {
        let action = message.attachments.isEmpty ? "send the message" : "send the message with its attachments"
        return await perform(on: ref.machineID, action: action, notice: .failure(ref)) { [self] in try await upload(message, with: $0, to: ref) } != nil
    }

    /// Uploads the attachments, then sends the text with their ids.
    /// `clientMessageId` is the outbox item's id: it stays the same on every resend. `progressOf`: the outbox message whose
    /// upload ring shows the bytes sent; it ends before the text goes, so a cancel never reaches the text.
    func upload(
        _ message: OutgoingMessage, with api: any FardeskService, to ref: SessionRef, clientMessageId: String? = nil,
        progressOf pendingID: UUID? = nil
    ) async throws -> MessageResult {
        let sessionID = ref.sessionID
        // `api` holds its token: only this stops the text of a machine or login forgotten during the upload (#480).
        let askedFor = lifetime(of: ref.machineID)
        let files = try message.attachments.map { (attachment: $0, data: try $0.bytes()) }
        let ring = files.isEmpty ? nil : pendingID
        if let ring { uploads.begin(ring, total: files.reduce(0) { $0 + Int64($1.data.count) }) }
        defer { if let ring { uploads.end(ring) } }
        var ids: [String] = []
        var done: Int64 = 0
        for file in files {
            let before = done
            let stored = try await api.uploadAttachment(
                sessionID: sessionID, data: file.data, mediaType: file.attachment.mediaType, filename: file.attachment.filename
            ) { [uploads] sent in
                guard let ring else { return }
                Task { @MainActor in uploads.update(ring, sent: before + sent) }
            }
            done += Int64(file.data.count)
            ids.append(stored.attachmentId)
            onAttachmentStored?(sessionID, stored.path, file.data)
        }
        if let ring { uploads.end(ring) }
        // Cancel came while the last file finished: the text stays here.
        try Task.checkCancellation()
        guard lifetime(of: ref.machineID) == askedFor else { throw CancellationError() }
        if let ring { outbox.textGoes(ring) }
        return try await api.message(
            sessionID: sessionID, text: message.textToSend, attachments: ids.isEmpty ? nil : ids, clientMessageId: clientMessageId
        )
    }

    @discardableResult
    public func decide(_ decision: PermissionDecision, requestID: String, in ref: SessionRef) async -> Bool {
        let id = ref.sessionID
        return await answering(requestID, in: ref) {
            await perform(on: ref.machineID, action: "answer the permission request", notice: .failure(ref)) {
                try await $0.decide(sessionID: id, requestID: requestID, decision: decision)
            } != nil
        }
    }

    /// Answers a plan ("Ready to code?"): approve with or without bypass, or send feedback with `revise`.
    @discardableResult
    public func decidePlan(
        _ ref: SessionRef, requestID: String, decision: PermissionDecision, message: String? = nil
    ) async -> Bool {
        let id = ref.sessionID
        return await answering(requestID, in: ref) {
            await perform(on: ref.machineID, action: "answer the plan", notice: .failure(ref)) {
                try await $0.decide(sessionID: id, requestID: requestID, decision: decision, message: message)
            } != nil
        }
    }

    @discardableResult
    public func answer(_ option: String, requestID: String, in ref: SessionRef) async -> Bool {
        let id = ref.sessionID
        return await answering(requestID, in: ref) {
            await perform(on: ref.machineID, action: "answer the question", notice: .failure(ref)) {
                try await $0.answer(sessionID: id, requestID: requestID, option: option)
            } != nil
        }
    }

    /// Answers a request with several questions (or an own answer and notes): one answer each, the first also as `option`.
    @discardableResult
    public func answer(_ chosen: QuestionAnswers, requestID: String, in ref: SessionRef) async -> Bool {
        let id = ref.sessionID
        let request = chosen.request
        return await answering(requestID, in: ref) {
            await perform(on: ref.machineID, action: "answer the questions", notice: .failure(ref)) {
                try await $0.answer(sessionID: id, requestID: requestID, request: request)
            } != nil
        }
    }

    /// Answers a dialog Claude Code itself asked with one of its choices.
    @discardableResult
    public func answerDialog(_ ref: SessionRef, requestID: String, answer: String) async -> Bool {
        let id = ref.sessionID
        return await answering(requestID, in: ref) {
            await perform(on: ref.machineID, action: "answer the dialog", notice: .failure(ref)) {
                try await $0.answerDialog(sessionID: id, requestID: requestID, answer: answer)
            } != nil
        }
    }

    /// The call behind an answer button of a card (`CardButton.Kind`) the computer takes as it is. False for a button
    /// that is no such answer (Send answers carries the card's own choices: `answer(_:requestID:in:)`).
    @discardableResult
    public func answerCard(_ kind: CardButton.Kind, requestID: String, in ref: SessionRef) async -> Bool {
        switch kind {
        case .allow: await decide(.allow, requestID: requestID, in: ref)
        case .deny: await decide(.deny, requestID: requestID, in: ref)
        case .option(let option): await answer(option, requestID: requestID, in: ref)
        case .plan(let choice): await decidePlan(ref, requestID: requestID, decision: choice.decision)
        case .dialog(let answer): await answerDialog(ref, requestID: requestID, answer: answer)
        default: false
        }
    }

    /// The card of a request leaves the moment it is answered (act first, tell the machine after); a refusal brings it
    /// back. The machine's own closed row, or a page that no longer lists the request, ends the mark otherwise.
    func answering(_ requestID: String, in ref: SessionRef, _ call: () async -> Bool) async -> Bool {
        feeds.markAnswered(requestID, for: ref)
        let done = await call()
        if !done { feeds.unmarkAnswered(requestID, for: ref) }
        return done
    }

    @discardableResult
    public func stop(_ ref: SessionRef) async -> Bool {
        let id = ref.sessionID
        return await perform(on: ref.machineID, action: "stop the chat", notice: .progress(ref)) { try await $0.stop(sessionID: id) } != nil
    }

    @discardableResult
    public func kill(_ ref: SessionRef, closeTab: Bool = false) async -> Bool {
        let id = ref.sessionID
        return await perform(on: ref.machineID, action: "end the chat", notice: .progress(ref)) {
            try await $0.kill(sessionID: id, closeTab: closeTab)
        } != nil
    }

    @discardableResult
    public func mute(_ muted: Bool, _ ref: SessionRef) async -> Bool {
        let id = ref.sessionID
        // The row shows the change at once; a refusal puts it back and says why.
        return await optimistically(ref, show: { $0.showNow(\.muted, muted, id: id) }) {
            await perform(on: ref.machineID, action: muted ? "mute the chat" : "unmute the chat", notice: .failureEverywhere(ref)) {
                try await $0.mute(sessionID: id, muted: muted)
            } != nil
        }
    }

    /// Rename, colour or pin a session (docs/design/SESSION-LABELS.md). The daemon pushes the new list right after.
    @discardableResult
    public func label(_ request: LabelRequest, _ ref: SessionRef, notice: CallNotice? = nil) async -> Bool {
        let id = ref.sessionID
        // The new name, colour or pin shows at once; a refusal undoes it and says why, in the chat and on the list.
        return await optimistically(ref, show: { $0.showLabelNow(request, id: id) }) {
            await perform(on: ref.machineID, action: Self.labelAction(request), notice: notice ?? .failureEverywhere(ref)) {
                try await $0.label(sessionID: id, request)
            } != nil
        }
    }

    /// A row change shown at once, before the machine confirmed it: `show` changes the row and returns its undo, `call`
    /// asks the machine. A refusal runs the undo, which puts back only what this change set, and only while the row
    /// still shows it (#341).
    func optimistically(_ ref: SessionRef, show: (inout MachineState) -> MachineState.RowUndo?, call: () async -> Bool) async -> Bool {
        let undo = try? state.act(on: ref.machineID, show)
        let done = await call()
        if !done, let undo { actOnRow(ref, undo) }
        return done
    }

    /// Gives the chat its own image, then re-reads the list so the row shows it (the label carries the new hash).
    @discardableResult
    public func setImage(_ data: Data, mediaType: String, for ref: SessionRef) async -> Bool {
        guard isAvailable(.sessionActions) else { return false }
        let id = ref.sessionID
        let done = await perform(on: ref.machineID, action: "set the chat image", notice: .failure(ref)) {
            try await $0.setImage(sessionID: id, data: data, mediaType: mediaType)
        } != nil
        if done { await refresh(machine: ref.machineID) }
        return done
    }

    @discardableResult
    public func clearImage(_ ref: SessionRef) async -> Bool {
        guard isAvailable(.sessionActions) else { return false }
        let id = ref.sessionID
        let done = await perform(on: ref.machineID, action: "remove the chat image", notice: .failure(ref)) {
            try await $0.clearImage(sessionID: id)
        } != nil
        if done { await refresh(machine: ref.machineID) }
        return done
    }

    /// The chat's image bytes for the app's image cache; nil when it has none or the machine does not answer.
    public func imageData(_ ref: SessionRef) async -> Data? {
        let id = ref.sessionID
        return await perform(on: ref.machineID, action: "read the chat image", origin: .background) {
            try await $0.image(sessionID: id)
        }
    }

    static func labelAction(_ request: LabelRequest) -> String {
        if let pinned = request.pinned { return pinned ? "pin the chat" : "unpin the chat" }
        if request.color != nil { return "change the colour" }
        return "rename the chat"
    }

}

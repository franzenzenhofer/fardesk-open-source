import FardeskModels

/// What the Coordinator remembers: read, one line deleted, everything forgotten.
extension AppModel {
    /// nil when its computer did not answer.
    public func coordinatorMemory() async -> CoordinatorMemory? {
        guard let machine = hubMachineID else { return nil }
        return await perform(on: machine, action: "read what the Coordinator remembers", origin: .background) { try await $0.coordinatorMemory() }
    }

    /// True when the line is gone.
    public func forgetCoordinatorNote(_ id: String) async -> Bool {
        guard let machine = hubMachineID else { return false }
        return await perform(on: machine, action: "delete what the Coordinator remembers", { try await $0.forgetCoordinatorNote(id: id) }) != nil
    }

    /// The whole memory and the whole history, on its computer and on this device. True when they are gone.
    public func forgetCoordinator() async -> Bool {
        guard let machine = hubMachineID else { return false }
        guard await perform(on: machine, action: "clear the Coordinator's history and memory", { try await $0.forgetCoordinator() }) != nil else { return false }
        for copy in machines.endpoints.map({ SessionRef(machineID: $0.id, sessionID: SessionSummary.coordinatorID) }) where copy != coordinatorRef {
            feeds.clear(copy)
            await removeCachedFeed(copy)
        }
        if let ref = coordinatorRef { await reloadChat(ref) }
        return true
    }
}

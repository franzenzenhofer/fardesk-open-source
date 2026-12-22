import FardeskClient
import FardeskModels
import Foundation

/// What happens to the held row order when a refresh ends.
public enum OrderAfterRefresh: Sendable {
    /// Pull to refresh: the moves held during active use apply now.
    case release
    /// A refresh after the user's own action on a row (hide, label, image): the other rows stay where they are.
    case keep
}

extension AppModel {
    /// How long pull to refresh turns at the longest: the reads go on after it and apply when they answer.
    static let pullRefreshCap: Duration = .seconds(4)

    /// Pull to refresh: returns when every read ended or after `pullRefreshCap`, whichever is first. The reads of a
    /// slow computer or hub are not cancelled; each answer is still applied the moment it arrives (see
    /// `readEverything`). Held row moves are applied when this returns unless `order` is `.keep`.
    public func refresh(order: OrderAfterRefresh = .release) async {
        defer { if order == .release { state.releaseHeldOrder() } }
        let (finished, signal) = AsyncStream.makeStream(of: Void.self, bufferingPolicy: .bufferingNewest(1))
        Task { [self] in
            await readEverything()
            signal.yield()
        }
        let cap = Task {
            try? await Task.sleep(for: Self.pullRefreshCap)
            signal.yield()
        }
        for await _ in finished { break }
        cap.cancel()
    }

    /// Like `refresh`, but returns only when every read ended (a caller that needs the answer, not the spinner).
    func refreshAll(order: OrderAfterRefresh = .release) async {
        defer { if order == .release { state.releaseHeldOrder() } }
        await readEverything()
    }

    /// Re-reads one machine only (after an action that changed one row there).
    public func refresh(machine machineID: UUID) async {
        guard let endpoint = machines.endpoints.first(where: { $0.id == machineID }) else { return }
        await readOverview(of: endpoint)
    }

    /// The hub's list first, because it decides which machines exist; then every machine (and beside them the hub's
    /// other chores), each answer applied the moment it arrives, so one slow computer holds back no other. A machine that does not answer is given up after
    /// the short poll timeout (an offline one after a shorter one).
    private func readEverything() async {
        let hub = isHubMode ? await readHubList() : nil
        async let chores: Void = maintain(hub)
        let endpoints = machines.endpoints
        await withTaskGroup(of: Void.self) { group in
            for endpoint in endpoints { group.addTask { await self.readOverview(of: endpoint) } }
        }
        await chores
    }

    private func maintain(_ hub: FardeskAPI?) async {
        if let hub { await maintainHub(hub) }
    }

    private func readOverview(of endpoint: MachineEndpoint) async {
        let readAt = machineGeneration(endpoint.id)
        let answer = await overview(of: endpoint, timeout: refreshTimeout(for: endpoint))
        applyOverview(answer, of: endpoint, readAt: readAt)
    }

    private func refreshTimeout(for endpoint: MachineEndpoint) -> TimeInterval {
        if case .offline? = (try? state.machine(id: endpoint.id))?.connection { return min(configuration.offlineProbeTimeout, configuration.hubPollTimeout) }
        return configuration.hubPollTimeout
    }

    /// `readAt` is the machine's stream count when the read started: an answer the stream has overtaken since is dropped,
    /// the live state is newer than this picture (see `AppModel+Generations.swift`). So is what says the computer could not
    /// be reached then (#456); a refused or moved login still counts.
    private func applyOverview(_ answer: Result<StreamEvent, any Error>, of endpoint: MachineEndpoint, readAt generation: Int) {
        switch answer {
        case .success(let hello):
            guard machineGeneration(endpoint.id) == generation else { return }
            apply(hello, from: endpoint.id)
        case .failure(let error):
            guard machineGeneration(endpoint.id) == generation || !(error.isTransport || error.machineOfflineMessage != nil) else { return }
            handleFailure(error, machineID: endpoint.id, action: "refresh the chats", origin: .background)
        }
    }

    private func overview(of endpoint: MachineEndpoint, timeout: TimeInterval) async -> Result<StreamEvent, any Error> {
        do {
            let api = try quickService(for: endpoint, timeout: timeout)
            async let machine = api.machine()
            async let sessions = api.sessions()
            return try await .success(.hello(machine: machine, sessions: sessions))
        } catch {
            return .failure(error)
        }
    }

    /// Like `service(for:)`, with a shorter wait for a computer that does not answer.
    private func quickService(for endpoint: MachineEndpoint, timeout: TimeInterval) throws -> any FardeskService {
        if let demo { return try demo.service(for: endpoint.id) }
        return try access.api(for: endpoint, timeout: timeout)
    }
}

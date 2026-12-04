import Foundation

/// The connectivity banner on screen (#235): `ConnectivityBanner.decide` says what is wrong, `ConnectivityBannerClock`
/// when it may show. The events "no machine answers" and "machines answer again" follow what is on screen, so a state
/// that never reached the screen writes nothing.
extension AppModel {
    /// The banner's clock: the system uptime, steady like the clock of the app's spinner.
    static var bannerNow: TimeInterval { ProcessInfo.processInfo.systemUptime }

    /// Launch, foreground or reconnect start: what the machines said before counts no more, and the quiet time starts.
    func restartConnectivityBanner() {
        bannerClock.restart(machines: state.machines.map(\.id), at: Self.bannerNow)
        showConnectivityBanner(restarted: true)
        updateConnectivityBanner()
    }

    /// The machine answered, or a fresh attempt failed: its connection counts for the banner again.
    func heardFrom(_ machineID: UUID) {
        guard bannerClock.heard(from: machineID) else { return }
        updateConnectivityBanner()
    }

    /// The user tapped the banner: one that only waits for its minimum time goes now.
    public func dismissConnectivityBanner() {
        bannerClock.dismiss(at: Self.bannerNow)
        showConnectivityBanner()
    }

    /// The Tailscale interface is read only when the machines' connections changed, never in a view body.
    func updateConnectivityBanner() {
        let connections = bannerClock.connections(of: state.machines)
        guard connections != bannerConnections else { return }
        bannerConnections = connections
        let wanted = ConnectivityBanner.decide(connections: connections, tailscaleIsOn: configuration.tailscaleIsOn)
        bannerClock.note(wanted, at: Self.bannerNow)
        showConnectivityBanner()
    }

    /// Puts on screen what the clock says now, writes the event when that changed, and looks again when it changes next.
    func showConnectivityBanner(restarted: Bool = false) {
        let now = Self.bannerNow
        bannerTick?.cancel()
        bannerTick = nil
        let banner = bannerClock.banner(at: now)
        if banner != connectivityBanner {
            if let line = ConnectivityBanner.report(from: connectivityBanner, to: banner, restarted: restarted) {
                recordEvent("network", line, since: banner == nil ? bannerShownAt : nil)
            }
            if banner == nil {
                bannerShownAt = nil
            } else if connectivityBanner == nil {
                bannerShownAt = Date()
            }
            connectivityBanner = banner
        }
        guard let next = bannerClock.nextChange(at: now) else { return }
        bannerTick = Task { [weak self] in
            try? await Task.sleep(for: .seconds(max(0, next - now)))
            guard !Task.isCancelled else { return }
            self?.showConnectivityBanner()
        }
    }
}

import FardeskModels
import Foundation

/// A reinstall keeps the Keychain (tokens, machine list copy) and loses the files; and pairing tells which other
/// computers the paired machine knows.
extension AppModel {
    /// Called by `start()` with the list just read from disk. Returns true when the saved login belonged to nothing and
    /// was wiped (the app is back on the onboarding screen).
    ///  - A list with machines or a hub: the Keychain copy is brought up to date.
    ///  - An empty list and a copy in the Keychain: the list is put back (the tokens still fit), no scan needed.
    ///  - An empty list, no copy, but tokens: an orphaned login (reinstall over a build that kept no copy): wiped.
    func settleReinstall() throws -> Bool {
        let mirror = configuration.machineMirror
        guard machines.isBlank else {
            if try mirror?.load() != machines { try mirror?.save(machines) }
            return false
        }
        if let copy = try mirror?.load(), !copy.isBlank {
            Breadcrumbs.mark("restore machines from keychain")
            machines = copy
            try configuration.machinesFile.save(copy)
            return false
        }
        guard try configuration.tokens.hasAnyToken() else { return false }
        Breadcrumbs.mark("wipe orphaned login")
        wipeEverything(reason: nil)
        return true
    }

    /// The computers of `peers` this app has no machine for (compared by host), kept to be shown once; direct mode only.
    func notePeers(_ peers: [Peer]) {
        guard !isHubMode else { return }
        let known = Set(machines.endpoints.compactMap(\.url.host))
        unpairedPeers = peers.filter { peer in peer.url.host.map { !known.contains($0) } ?? false }
    }

    /// What the list says: the names of the peers still not paired, nothing once they are.
    public var missingPeerNames: [String] {
        let known = Set(machines.endpoints.compactMap(\.url.host))
        return unpairedPeers.filter { peer in peer.url.host.map { !known.contains($0) } ?? false }.map(\.name)
    }

    public var hasUnpairedPeers: Bool { !isHubMode && !missingPeerNames.isEmpty }

    public func dismissUnpairedPeers() {
        unpairedPeers = []
    }
}

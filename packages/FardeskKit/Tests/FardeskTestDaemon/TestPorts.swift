import Foundation
import Synchronization

/// Ports for servers that must know theirs before they listen. A port the system hands out (bind to 0, then let go) is
/// anybody's again until the server takes it: with several test processes side by side another test's server got it, and a
/// test talked to that one (2026-12-23). So every test process has a block of ports of its own, below the range the system
/// hands out from (49152 and up). It owns the block while it holds the block's first port, which ends with the process.
/// The daemon's own tests share the scheme and the numbers (daemon/fardeskd/test/support/ports.ts).
enum TestPorts {
    private static let first = 20_000
    private static let blockSize = 100
    private static let blockCount = 250

    private struct Block {
        let base: Int
        var used = 0

        /// The ports of the block after its first one, in turns: the one given out last comes back last.
        mutating func next() -> Int {
            defer { used += 1 }
            return base + 1 + used % (blockSize - 1)
        }
    }

    private static let own = Mutex<Block?>(nil)

    /// A port of this process's block on which nothing listens.
    static func next() throws -> Int {
        try own.withLock { own in
            var block = try own ?? claimBlock()
            defer { own = block }
            for _ in 1..<blockSize {
                let port = block.next()
                if let probe = boundSocket(port) {
                    close(probe)
                    return port
                }
            }
            throw TestDaemonError.noFreePort
        }
    }

    private static func claimBlock() throws -> Block {
        let start = Int(getpid())
        for offset in 0..<blockCount {
            let base = first + (start + offset) % blockCount * blockSize
            // Never closed: it is the claim. The daemons this process starts must not inherit it.
            if let claim = boundSocket(base), fcntl(claim, F_SETFD, FD_CLOEXEC) == 0 { return Block(base: base) }
        }
        throw TestDaemonError.noFreePort
    }

    /// A socket bound to `port` on loopback; nil when somebody has the port.
    private static func boundSocket(_ port: Int) -> Int32? {
        let descriptor = socket(AF_INET, SOCK_STREAM, 0)
        guard descriptor >= 0 else { return nil }
        var address = sockaddr_in()
        address.sin_family = sa_family_t(AF_INET)
        address.sin_addr.s_addr = inet_addr("127.0.0.1")
        address.sin_port = in_port_t(port).bigEndian
        let bound = withUnsafePointer(to: &address) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(descriptor, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
        guard bound == 0 else {
            close(descriptor)
            return nil
        }
        return descriptor
    }
}

import Foundation
import Network

/// A real WebSocket server on a free local port for stream tests that need frames the test daemon never sends: every
/// connection gets the given text frames in order and then stays open.
public final class LocalWebSocketServer: @unchecked Sendable {
    private let listener: NWListener
    private let queue = DispatchQueue(label: "local-websocket-server")
    private let frames: [String]
    private let lock = NSLock()
    /// Held so a connection stays open after its frames were sent.
    private var connections: [NWConnection] = []

    public var port: UInt16 { listener.port?.rawValue ?? 0 }

    public init(frames: [String]) throws {
        self.frames = frames
        let parameters = NWParameters.tcp
        let webSocket = NWProtocolWebSocket.Options()
        webSocket.autoReplyPing = true
        parameters.defaultProtocolStack.applicationProtocols.insert(webSocket, at: 0)
        listener = try NWListener(using: parameters, on: .any)
    }

    public func start() async throws {
        listener.newConnectionHandler = { [self] connection in
            lock.withLock { connections.append(connection) }
            connection.stateUpdateHandler = { [self] state in
                if case .ready = state { send(frames, on: connection) }
            }
            connection.start(queue: queue)
        }
        try await listener.startAndWait(queue: queue)
    }

    public func stop() {
        lock.withLock { connections.forEach { $0.cancel() } }
        listener.cancel()
    }

    private func send(_ frames: [String], on connection: NWConnection) {
        for frame in frames {
            let context = NWConnection.ContentContext(identifier: "frame", metadata: [NWProtocolWebSocket.Metadata(opcode: .text)])
            connection.send(content: Data(frame.utf8), contentContext: context, isComplete: true, completion: .idempotent)
        }
    }
}

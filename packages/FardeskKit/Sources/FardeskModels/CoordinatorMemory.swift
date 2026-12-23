import Foundation

/// Contract name `CoordinatorMemory`: what the Coordinator keeps about its owner over every new start
/// (`GET /v1/coordinator/memory`, feature `coordinator-chat`), in short lines the owner can read and delete.
public struct CoordinatorMemory: Codable, Sendable, Hashable {
    public struct Note: Codable, Sendable, Hashable, Identifiable {
        public let id: String
        public let text: String
        public let at: Date

        public init(id: String, text: String, at: Date) {
            self.id = id
            self.text = text
            self.at = at
        }
    }

    public let notes: [Note]

    public init(notes: [Note]) {
        self.notes = notes
    }
}

extension SessionSummary {
    /// The one id of the Coordinator's chat (feature `coordinator-chat`).
    public static let coordinatorID = "coordinator"
}

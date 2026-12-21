import FardeskModels
import Foundation

extension FardeskAPI {
    /// What became of a message the computer answered `queued` (feature `queued-watch`). Nil when this computer does not
    /// know the id (404 `not_found`): the caller then goes by time.
    public func queuedMessageStatus(sessionID: String, clientMessageId: String) async throws -> QueuedMessageStatus? {
        do {
            return try await send(APIRequest(
                method: .get, segments: Self.sessionPath(sessionID, "messages", clientMessageId)))
        } catch let error as FardeskAPIError {
            guard case .server(let status, _) = error, status == 404, error.code == .notFound else { throw error }
            return nil
        }
    }
}

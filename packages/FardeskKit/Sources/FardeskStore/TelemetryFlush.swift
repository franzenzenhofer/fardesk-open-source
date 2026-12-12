import FardeskClient
import FardeskModels
import Foundation

enum TelemetryVerdict {
    case taken
    /// The machine answered invalid_request: this batch can never be accepted.
    case refused
    case failed
}

/// The one way the app and the CLI deliver their queued reports (#349): the oldest batch goes to every machine at the
/// same time and leaves the queue when one machine took it (the machines drop duplicates by id), or when every machine
/// refused it, because a refused batch sent again is refused again and would block every report after it.
public enum TelemetryFlush {
    /// Sends the oldest batch of `queue` to `apis`. A failure here is silent: reporting the reporting would never end.
    public static func sendOldestBatch(of queue: TelemetryQueue, to apis: [FardeskAPI]) async {
        let batch = Array(queue.pending.prefix(TelemetryBatch.maxReports))
        guard !batch.isEmpty, !apis.isEmpty else { return }
        let verdicts = await withTaskGroup(of: TelemetryVerdict.self) { group in
            for api in apis {
                group.addTask { await send(batch, with: api) }
            }
            var all: [TelemetryVerdict] = []
            for await verdict in group { all.append(verdict) }
            return all
        }
        if verdicts.contains(.taken) || verdicts.allSatisfy({ $0 == .refused }) {
            queue.remove(ids: Set(batch.map(\.id)))
        }
    }

    private static func send(_ batch: [TelemetryReport], with api: FardeskAPI) async -> TelemetryVerdict {
        do {
            _ = try await api.reportTelemetry(batch)
            return .taken
        } catch {
            if case .server(_, let response)? = error as? FardeskAPIError, response.error.code == .invalidRequest { return .refused }
            return .failed
        }
    }
}

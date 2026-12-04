import Foundation

/// Hears URLSession count the bytes of a request body as the system sends them, for the progress ring of a picture on
/// its way (#185). The numbers are the system's own: nothing is estimated. Bytes sent are not yet bytes the computer
/// stored; the upload ends when the computer answered.
final class UploadCounter: NSObject, URLSessionTaskDelegate, Sendable {
    private let progress: @Sendable (Int64) -> Void

    init(_ progress: @escaping @Sendable (Int64) -> Void) {
        self.progress = progress
    }

    func urlSession(
        _ session: URLSession, task: URLSessionTask, didSendBodyData bytesSent: Int64, totalBytesSent: Int64,
        totalBytesExpectedToSend: Int64
    ) {
        progress(totalBytesSent)
    }
}

import FardeskDemo
import FardeskModels
import Foundation
import Testing

@testable import FardeskStore

/// The progress ring of a picture on its way, Cancel on it, and a send the computer refused (#185, #165).
@MainActor
struct UploadProgressTests {
    @Test func aTransferMovesForwardInWholePercentAndALateCountNeverBringsItBack() {
        let uploads = UploadProgress()
        let id = UUID()
        uploads.begin(id, total: 1000)
        #expect(uploads.transfer(id)?.fraction == nil, "nothing counted yet: the ring turns")
        uploads.update(id, sent: 3)
        #expect(uploads.transfer(id)?.sent == 3, "the first count turns the ring into a value")
        uploads.update(id, sent: 5)
        #expect(uploads.transfer(id)?.sent == 3, "the same whole percent: no redraw")
        uploads.update(id, sent: 500)
        uploads.update(id, sent: 400)
        #expect(uploads.transfer(id)?.fraction == 0.5, "reports out of order never move it back")
        uploads.update(id, sent: 5000)
        #expect(uploads.transfer(id)?.fraction == 1, "never more than all of it")
        uploads.end(id)
        uploads.update(id, sent: 1000)
        #expect(uploads.transfer(id) == nil, "a late report never brings an ended transfer back")
    }

    private func demo(_ trouble: DemoTrouble) async throws -> (AppModel, SessionRef) {
        let model = AppModel.makeDemo(world: try DemoWorld(replyDelay: .milliseconds(20), trouble: trouble))
        await model.start()
        for machine in model.state.machines {
            if let found = machine.sessions.first(where: { $0.cwd.hasSuffix("invoice-parser") }) {
                let ref = SessionRef(machineID: machine.id, sessionID: found.id)
                await model.openSession(ref)
                return (model, ref)
            }
        }
        throw UploadTestError.timeout("no demo session")
    }

    private func eventually(_ what: String, _ condition: () -> Bool) async throws {
        let deadline = Date().addingTimeInterval(10)
        while !condition() {
            guard Date() < deadline else { throw UploadTestError.timeout(what) }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    private static let picture = OutgoingAttachment(source: .data(Data(repeating: 7, count: 40_000)), mediaType: "image/png", filename: "picture-1.png")

    @Test func aPictureShowsItsProgressAndCancelLeavesTheMessageToSendAgain() async throws {
        let (model, ref) = try await demo(DemoTrouble(slowUploads: true))
        defer { model.endDemo() }
        let before = model.feeds.feed(for: ref).activities.count
        _ = await model.submit(OutgoingMessage(text: "look at this", attachments: [Self.picture]), to: ref)
        let id = try #require(model.outbox.pending(for: ref).first?.id)
        try await eventually("a counted step") { (model.uploads.transfer(id)?.fraction ?? 0) > 0 }
        #expect(model.uploads.transfer(id)?.total == 40_000)
        model.cancelUpload(id)
        try await eventually("the message kept as not sent") { model.outbox.message(id)?.canRetry == true }
        #expect(model.outbox.message(id)?.state == .failed(AppModel.cancelledUpload))
        #expect(model.uploads.transfer(id) == nil, "the ring is gone")
        #expect(model.outbox.message(id)?.deliveryFooter.isFailed == true)
        try await Task.sleep(for: .milliseconds(100))
        #expect(model.feeds.feed(for: ref).activities.count == before, "the text never went")
        let event = model.configuration.telemetry.pending.last { $0.message.hasPrefix("send the message:") }
        #expect(event?.message == "send the message: failed (cancelled by the owner), attempt 1, kept to send again")
        model.cancelUpload(id)
        #expect(model.outbox.message(id)?.state == .failed(AppModel.cancelledUpload), "no ring, no cancel")
    }

    @Test func aRefusedSendFailsAtOnceAndATapSendsItAgain() async throws {
        let (model, ref) = try await demo(DemoTrouble(refuseFirstSend: true))
        defer { model.endDemo() }
        _ = await model.submit(OutgoingMessage(text: "please refuse me once"), to: ref)
        let id = try #require(model.outbox.pending(for: ref).first?.id)
        try await eventually("not sent") { model.outbox.message(id)?.canRetry == true }
        let footer = try #require(model.outbox.message(id)?.deliveryFooter)
        #expect(footer.caption == .words("Not sent") && footer.isFailed && !footer.allowsQuoteAndDetails && footer.offersDiscard)
        #expect(model.outbox.message(id)?.statusLabel == "Not sent: \(DemoTrouble.refusal)", "the reason stays reachable")
        let event = model.configuration.telemetry.pending.last { $0.message.hasPrefix("send the message:") }
        #expect(event?.message == "send the message: failed (refused with status 400 invalid_request), attempt 1, not sent, no retry")
        model.retry(id)
        try await eventually("sent on the second attempt") { model.outbox.message(id).map { $0.state == .sent || $0.state == .delivered } ?? true }
        let done = model.configuration.telemetry.pending.last { $0.message.hasPrefix("send the message:") }
        #expect(done?.message == "send the message: done, attempt 2")
    }
}

private enum UploadTestError: Error { case timeout(String) }

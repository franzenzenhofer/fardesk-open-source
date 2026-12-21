import FardeskModels
import FardeskStore
import SwiftUI

/// The permissions and questions Claude waits on, as the last rows of the feed. They come with the render
/// (`FeedRender.requests`), so a card changes in the same update as the rows, never one layout before them.
struct PendingRequestCards: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    let requests: FeedRequests

    var body: some View {
        ForEach(requests.pending) { RequestCard(activity: $0, ref: ref) }
        ForEach(requests.atComputer) { activity in
            if let presentation = TerminalRequestPresentation(activity), let session = model.session(ref) {
                TerminalRequestCard(presentation: presentation, ref: ref, session: session)
            }
        }
    }
}

/// The "needs you" card of a waiting session whose feed holds no request card (`AttentionCard`): a dialog open in
/// the terminal, or an approval or question still loading. A session counted as "needs you" never opens on nothing.
/// What it says and offers is `CardFace.attention`: Fix it only where the chat is really stuck; a chat at its computer
/// has its one Take over in the bottom area.
/// A wait at the computer that no request describes shows the dialog itself where the computer can read it from the
/// terminal's screen (#255): its words line for line, its numbered choices as the card's answers. The words stay in this
/// view: never in a notification, a log, telemetry or a report.
struct AttentionCardView: View {
    /// The computer reads the screen at most this often for one chat; the card asks again while it stays in sight.
    private static let rereadEvery: Duration = .seconds(30)
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    /// From the render (`FeedRequests.showsRequest`): a request card is there, or one was just answered here.
    let feedShowsRequest: Bool
    @State private var screen: ScreenDialogResult?
    @State private var outcome: ScreenOutcome?
    @State private var gate = PendingChoice()

    var body: some View {
        if let session = model.session(ref), let card = AttentionCard.resolve(session: session, feedShowsRequest: feedShowsRequest) {
            let asks = card.asksForScreenDialog(machineReadsScreens: model.readsScreenDialogs(on: ref.machineID))
            let read = asks ? screen : nil
            let dismissable = model.dismissesWaits(on: ref.machineID)
            let shownOutcome = outcome?.textShown(for: read?.dialog?.id, sessionID: ref.sessionID)
            CardFrame(face: .attention(card, session: session, screen: read, outcome: shownOutcome, dismissable: dismissable),
                      ref: ref, gate: gate, perform: choose) {
                if let dialog = read?.dialog, read?.shown == true {
                    PreviewBox(preview: QuestionDetails.Preview(dialog.text), identifier: "screen-dialog-text")
                } else if case .atComputer(let dialog) = card {
                    Text(dialog).font(.body).textSelection(.enabled)
                }
            }
            .disabledInDemo(.sessionActions)
            .task(id: asks) {
                guard asks else { return }
                while !Task.isCancelled {
                    await reread()
                    try? await Task.sleep(for: Self.rereadEvery)
                }
            }
        }
    }

    private func reread() async {
        screen = await model.screenDialog(ref) ?? screen
    }

    /// A choice of the dialog: typed only into the dialog the card showed; the card then says what came of it and reads
    /// the screen again.
    private func choose(_ kind: CardButton.Kind) {
        guard case .screenChoice(let dialogID, let digit) = kind else { return }
        $gate.send(kind) {
            let refusal = await model.answerScreenDialog(ref, dialogID: dialogID, digit: digit)
            outcome = ScreenOutcome(sessionID: ref.sessionID, dialogID: dialogID, text: refusal ?? CardWords.typedAtComputer)
            await reread()
            return refusal == nil
        }
    }
}

/// The sign of life at the end of a working chat (`WorkingLine`): three moving dots at once, the running step's name
/// beside them when a message waits behind it, other words only after a long quiet. It counts the quiet time from the
/// last change of the chat's end and asks again every few seconds. The chat's end comes with the render, so the line
/// moves in the same update as the rows.
struct WorkingLineRow: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    let last: FeedBlock?
    let hasPending: Bool
    /// The step that runs above the owner's own rows, from the render (`StepsLook.runningStepAboveOwnRows`).
    var stepAbove: String?
    @State private var quietSince = Date()

    private static let tick: TimeInterval = 5

    var body: some View {
        TimelineView(.periodic(from: .now, by: Self.tick)) { context in
            let quiet = context.date.timeIntervalSince(quietSince)
            if let session = model.session(ref),
                let sign = WorkingLine.sign(
                    status: session.status, lastBlock: last, hasPending: hasPending, quietFor: quiet,
                    stepAbove: stepAbove) {
                // The attention card of this chat (a stall) and a repair that runs or just finished both already show
                // a recovery action; the working line offers its own only when neither is on the screen (#556).
                let attentionOffersFixIt = AttentionCard.resolve(session: session, feedShowsRequest: false)?.offersFixIt(for: session) == true
                let repairShown = model.repairRun(for: .chat(ref)) != nil
                HStack(spacing: 8) {
                    HStack(spacing: 8) {
                        WaveDots()
                            .padding(.horizontal, 12)
                            .padding(.vertical, 9)
                            .background(ChatStyle.cardFill, in: .capsule)
                        words(sign).font(.footnote)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel(WorkingLine.spoken(sign))
                    if WorkingLine.offersFixIt(quietFor: quiet, attentionOffersFixIt: attentionOffersFixIt, repairShown: repairShown) {
                        RepairButton(target: .chat(ref), look: .inline)
                    }
                }
                .foregroundStyle(.secondary)
                .accessibilityIdentifier("working-line")
            }
        }
        .onChange(of: last?.id) { quietSince = Date() }
        .onChange(of: hasPending) { quietSince = Date() }
    }

    /// The words beside the dots. A running step's name stays on one line and is cut at its end (320 pt), while the
    /// words after it keep their place.
    @ViewBuilder
    private func words(_ sign: WorkingLine.Sign) -> some View {
        switch sign {
        case .dots:
            EmptyView()
        case .words(let words):
            Text(words)
        case .step(let step, let then):
            HStack(spacing: 4) {
                Text(step).lineLimit(1).truncationMode(.tail)
                if let then { Text(then).lineLimit(1).layoutPriority(1) }
            }
        }
    }
}

/// The working line's three grey dots, pulsing in a wave (`Motion.wave`, spec 5.3). They take exactly the box of the
/// bold title-size ellipsis symbol the line showed before, so the row keeps its height and place. The loop runs only
/// while the dots are in view and the app is in front (`SightedLoop`).
private struct WaveDots: View {
    @ScaledMetric(relativeTo: .title3) private var dot: CGFloat = 5.5

    var body: some View {
        Image(systemName: "ellipsis")
            .font(.title3.weight(.bold))
            .hidden()
            .overlay {
                SightedLoop { time in
                    HStack(spacing: dot * 0.6) {
                        ForEach(0..<Motion.wave.dots, id: \.self) { index in
                            Circle()
                                .frame(width: dot, height: dot)
                                .scaleEffect(Motion.wave.scale(of: index, at: time))
                                .opacity(Motion.wave.opacity(of: index, at: time))
                        }
                    }
                }
            }
    }
}

/// The step log as a row of the feed ("Loading the last 50 rows...") while something runs, failed, or the feed
/// has no rows to show yet.
struct FeedStepLog: View {
    @Environment(AppModel.self) private var model
    let ref: SessionRef
    /// The render holds rows (its blocks are the feed's shown rows, grouped).
    let feedHasRows: Bool

    var body: some View {
        if let log = model.stepLogs[ref], log.isVisible(feedHasRows: feedHasRows) {
            StepLogView(log: log)
        }
    }
}

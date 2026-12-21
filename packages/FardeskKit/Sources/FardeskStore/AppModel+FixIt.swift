import FardeskModels
import Foundation

/// "Fix it" (Actions menu, the card of a stuck chat, every failure): one repair per problem (`AppModel+Repair.swift`).
/// First the app does what it can by itself (take the chat over, resume it, send its "Not sent" messages again:
/// `FixItAction`); what is left goes to a fresh helper on the affected computer, else to the Coordinator on the hub, else
/// it waits for one to answer. The order of those places is `FixItPlan.ways`.
public enum FixItPlan: Equatable, Sendable {
    case onMachine(UUID)
    case onCoordinator(UUID)

    /// Where a helper may go, in the order the repair tries them: the affected computer when it answers, then the
    /// Coordinator on the hub when that answers and is switched on. Empty: the repair waits for a connection.
    public static func ways(helperMachine: UUID?, helperMachineOnline: Bool, hub: UUID?, hubOnline: Bool,
                            coordinatorEnabled: Bool) -> [FixItPlan] {
        var ways: [FixItPlan] = []
        if let helperMachine, helperMachineOnline { ways.append(.onMachine(helperMachine)) }
        if let hub, hubOnline, coordinatorEnabled { ways.append(.onCoordinator(hub)) }
        return ways
    }

    /// "Fix it: <title of the stuck chat>", within the label length the daemon takes.
    public static func name(for session: SessionSummary) -> String {
        UTF16Limit.cut("Fix it: \(session.displayTitle)", to: SessionLabelName.maxLength)
    }

    /// Fix it never types into a terminal blind (#240): a helper once pressed Enter four times into a terminal it had
    /// not read.
    public static let neverBlind = """
        Never press a key in its terminal blind: read the screen first (tmux capture-pane, or the terminal's own text), \
        press one key only when that screen shows the very dialog you answer, and read it again before any further key.
        """

    /// What the request a chat waits on asks, in a few words, for the helper to compare with the screen: the tool and the
    /// start of its command or file, the question, or the dialog. Nil for anything that is no request.
    public static func request(_ activity: Activity) -> String? {
        switch activity {
        case .permission(let permission) where permission.plan != nil:
            return "a plan to approve (\(CardWords.readyToCode))"
        case .permission(let permission):
            let what = permission.summary.isEmpty ? permission.title : permission.summary
            return "a permission for \(permission.tool): \(UTF16Limit.cut(what, to: requestLength))"
        case .question(let question):
            return "a question: \(UTF16Limit.cut(question.text, to: requestLength))"
        case .dialog(let dialog):
            return "a dialog of Claude Code (\(dialog.dialogKind))"
        default:
            return nil
        }
    }

    /// The start of a long command is enough to find its dialog on the screen.
    static let requestLength = 200
}

extension AppModel {
    /// Fix it on a chat (the Actions menu, a card): the repair of that chat.
    public func fixIt(_ ref: SessionRef) {
        repair(.chat(ref))
    }

    /// Fix it on a failure (every failure surface): the repair of what the failure is about (`repairTarget(for:)`).
    public func fix(_ failure: FailureContext) {
        repair(repairTarget(for: failure), failure: failure)
    }

    /// What a failure's Fix it repairs: the one message it is about, its chat, a chat the computer no longer lists, or
    /// the failure itself when it belongs to no chat (a start, an alert). The screen reads the progress under this key.
    public func repairTarget(for failure: FailureContext) -> RepairTarget {
        guard let chat = failure.chat, !chat.isStarting, !chat.isPendingCoordinator else {
            return .failure(failure.id, machine: failure.machineID)
        }
        if let message = outbox.pending(for: chat).first(where: { $0.failure?.id == failure.id }) {
            return .message(chat, message.id)
        }
        return chatSummary(chat) == nil ? .missingChat(chat) : .chat(chat)
    }
}

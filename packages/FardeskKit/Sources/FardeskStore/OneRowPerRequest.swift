import FardeskModels

/// One row per request (#249, owner 2026-12-01: "double question and confirmation of the same question"). A question,
/// permission or plan has two rows: the daemon's request row (id "req-...", it knows the choice) and the transcript row
/// of the tool call it was asked for. A settled request row that names its call (`toolUseId`) goes once the transcript
/// row of that call is in the feed; the row that stays shows the choice. An open request row stays: it is the card.
/// A settled plan row stays too: it is the only row that shows the plan and what was decided.
extension Activity {
    /// The tool call this settled request row was asked for; nil for any other row, and for an open request.
    var settledCall: String? {
        guard !isPendingRequest, !isTerminalRequest else { return nil }
        switch self {
        case .question(let question): return question.toolUseId
        // A plan's row holds the plan itself, and the tool row of the call shows none of it: the plan row stays.
        case .permission(let permission): return permission.plan == nil ? permission.toolUseId : nil
        default: return nil
        }
    }

    /// This transcript row, showing the choice the request row knew when it names none itself.
    func taking(answerOf request: Activity) -> Activity {
        guard case .question(let row) = self, row.state == .answered, row.answer == nil,
              case .question(let asked) = request, let answer = asked.answer else { return self }
        return .question(row.showing(answer: answer))
    }

    /// The feed with one row per request: a settled request row whose call has its transcript row here leaves, and that
    /// row takes its choice.
    static func oneRowPerRequest(_ activities: [Activity]) -> [Activity] {
        let requests = Dictionary(activities.compactMap { row in row.settledCall.map { ($0, row) } }) { _, newer in newer }
        guard !requests.isEmpty else { return activities }
        let present = Set(activities.map(\.id))
        return activities.compactMap { row in
            if let call = row.settledCall, present.contains(call) { return nil }
            return requests[row.id].map { row.taking(answerOf: $0) } ?? row
        }
    }
}

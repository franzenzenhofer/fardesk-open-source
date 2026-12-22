import Foundation

// Payload structs for each `kind` of Activity. The `kind` discriminator itself is
// written and read by `Activity`, never stored here.

public struct UserActivity: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let ts: Date
    public let text: String
    /// The measured pictures the text names (feature "picture-preview"); nil from an older daemon.
    public let pictures: [PictureFacts]?
}

extension UserActivity {
    private enum CodingKeys: String, CodingKey {
        case id, ts, text, pictures
    }

    /// Pictures that cannot be read leave the row as an older daemon sends it: the row itself always counts.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        ts = try c.decode(Date.self, forKey: .ts)
        text = try c.decode(String.self, forKey: .text)
        pictures = c.tolerant([PictureFacts].self, forKey: .pictures)
    }
}

public struct AssistantActivity: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let ts: Date
    public let text: String
    /// "plan": a plan Claude wrote to be read; "session": a message of another session; "command": what a
    /// "!" command of the user printed. Absent on Claude's own words and
    /// from an older daemon. The first line of the text names it already.
    public let origin: String?
}

public struct SystemActivity: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let ts: Date
    public let text: String
}

extension SystemActivity {
    private enum KnownKeys: String, CodingKey {
        case id, ts
    }

    /// An activity of a kind a newer daemon added: shown as a neutral system line.
    init(unknownKindFrom decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: KnownKeys.self)
        id = try c.decode(String.self, forKey: .id)
        ts = try c.decode(Date.self, forKey: .ts)
        text = unknownStateText
    }
}

public struct ToolActivity: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let ts: Date
    public let tool: String
    public let title: String
    public let status: ToolStatus
    public let hasDetail: Bool
    public let durationMs: Int?
}

extension ToolActivity {
    private enum CodingKeys: String, CodingKey {
        case id, ts, tool, title, status, hasDetail, durationMs
    }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        ts = try c.decode(Date.self, forKey: .ts)
        tool = try c.decode(String.self, forKey: .tool)
        title = try c.decode(String.self, forKey: .title)
        status = try c.decode(ToolStatus.self, forKey: .status)
        hasDetail = try c.decode(Bool.self, forKey: .hasDetail)
        durationMs = try c.decode(Int?.self, forKey: .durationMs)
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(id, forKey: .id)
        try c.encode(ts, forKey: .ts)
        try c.encode(tool, forKey: .tool)
        try c.encode(title, forKey: .title)
        try c.encode(status, forKey: .status)
        try c.encode(hasDetail, forKey: .hasDetail)
        try c.encode(durationMs, forKey: .durationMs)
    }
}

public struct FilesActivity: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let ts: Date
    public let title: String
    public let changed: [String]
}

public struct QuestionActivity: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let ts: Date
    public let requestId: String
    public let text: String
    public let options: [String]
    public let state: QuestionState
    /// With state `.terminal`: tapping an option types its number into the dialog at the computer. Absent otherwise.
    public let typable: Bool?
    /// Every question of the request, the first one included; absent from a daemon without "question-parts".
    public let questions: [QuestionPart]?
    /// With state `.answered`: the answers joined with " | ", or "Chat about this". Absent from a daemon without "question-notes".
    public let answer: String?
    /// On a request row (id "req-..."): the tool call it was asked for, once the computer knows it (#249). The transcript
    /// row of that call has this id; once it is in the chat, the request row goes. Absent from an older daemon.
    public let toolUseId: String?

    /// The same row, showing this choice (#249: the request row knew it, the transcript row of the same call did not).
    public func showing(answer: String?) -> QuestionActivity {
        QuestionActivity(id: id, ts: ts, requestId: requestId, text: text, options: options, state: state, typable: typable,
                         questions: questions, answer: answer, toolUseId: toolUseId)
    }
}

/// One question of a request that asks several (`QuestionActivity.questions`).
public struct QuestionPart: Codable, Sendable, Hashable {
    public let text: String
    public let options: [String]
    public let multiSelect: Bool
    /// Short tag above the question; absent from a daemon without "question-previews".
    public let header: String?
    /// Description and preview per option, in the order of `options`; absent from a daemon without "question-previews".
    public let optionDetails: [OptionDetail]?

    public init(text: String, options: [String], multiSelect: Bool, header: String? = nil, optionDetails: [OptionDetail]? = nil) {
        self.text = text
        self.options = options
        self.multiSelect = multiSelect
        self.header = header
        self.optionDetails = optionDetails
    }
}

/// What Claude Code shows next to one option: a description and a preview (markdown for a monospace box, can be long).
public struct OptionDetail: Codable, Sendable, Hashable {
    public let label: String
    public let description: String?
    public let preview: String?

    public init(label: String, description: String? = nil, preview: String? = nil) {
        self.label = label
        self.description = description
        self.preview = preview
    }
}

public struct PermissionActivity: Codable, Sendable, Hashable, Identifiable {
    public let id: String
    public let ts: Date
    public let requestId: String
    public let tool: String
    public let title: String
    public let summary: String
    public let cwd: String
    public let destructive: Bool
    public let state: PermissionState
    /// With state `.terminal`: Allow or Deny types the matching key into the dialog at the computer. Absent otherwise.
    public let typable: Bool?
    /// ExitPlanMode only: the whole plan as markdown. Absent for every other tool.
    public let plan: String?
    /// ExitPlanMode only: the choices the machine offers, a subset of "approve_bypass", "approve_auto", "approve_manual"
    /// and "revise". Absent from a daemon without the "plan-approval" feature.
    public let planChoices: [String]?
    /// On a request row (id "req-..."): the tool call it was asked for, once the computer knows it (#249). Absent from an
    /// older daemon.
    public let toolUseId: String?
}

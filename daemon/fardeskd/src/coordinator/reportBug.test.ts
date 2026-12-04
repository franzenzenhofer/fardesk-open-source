// The Coordinator tool report_bug (feature "bug-reports", #219, round 15 row 4.2): it drafts a report from a failure record
// or a description, asks the owner through the question gate with the whole text as the preview, and posts only after
// Send, with a poster that the tests replace by a fake: nothing is ever posted from a test.
import { describe, expect, it } from "vitest";
import { ask as askInput, setupBroker } from "../../test/support/brokerSetup.js";
import { COMPUTER, FOLDER, HOME, KNOWN, PRIVATE_VALUES } from "../../test/support/fakeComputer.js";
import { HEX_TOKEN } from "../../test/support/plantedSecrets.js";
import { FEATURES } from "../contract/features.js";
import { questionActivitySchema } from "../contract/schema.js";
import type { BrokerAnswer } from "../permissions/broker.js";
import { reportText } from "../bugReport/build.js";
import type { BugReport } from "../bugReport/build.js";
import { DO_NOT_SEND, MAX_ROUNDS, SEND, addTo } from "../bugReport/flow.js";
import type { BugReportDesk, OwnerQuestion } from "../bugReport/flow.js";
import type { IssueMatch } from "../bugReport/search.js";
import { askThroughBroker } from "./reportDesk.js";
import { coordinatorSystemPrompt } from "./session.js";
import { reportBug } from "./toolsBugReport.js";
import type { CoordinatorBackend } from "./types.js";

const REPOSITORY = "example-owner/example-repo";
const ISSUE_URL = "https://github.com/example-owner/example-repo/issues/7";
const VERSIONS = { daemon: "4.30.0", node: "v24.11.0", platform: "darwin arm64", agents: { claude: "2.1.30" } };
const RECORD = { id: "f-0123456789abcdef", route: "POST /v1/sessions/new", status: 500, code: "internal", message: "internal error", error: { name: "Error", message: `spawn ENOENT in ${FOLDER}`, code: "ENOENT", cause: null }, log: [`Bearer ${HEX_TOKEN}`] };
const ARGS = { title: "A new chat fails with internal error", description: "Starting a new chat in a project folder failed with internal error. Expected: the chat starts." };

type Fake = {
  desk: BugReportDesk;
  asked: OwnerQuestion[];
  posted: { repository: string; report: BugReport }[];
  comments: { repository: string; number: number; report: BugReport }[];
  searches: { repository: string; words: string[] }[];
  reads: { machine: string; failureId: string }[];
  notes: { machine: string; failureId: string; issue: string; onOwnMachine: boolean }[];
  record: Record<string, unknown>;
  noteFails: boolean;
};

type FakeOptions = { repository?: string | null; loggedIn?: boolean; found?: IssueMatch[] | Error; record?: Record<string, unknown>; noteFails?: boolean };

const matchOf = (number: number, title: string): IssueMatch => ({ number, title, url: `https://github.com/${REPOSITORY}/issues/${String(number)}` });
const MATCHES = [matchOf(12, "New chat fails with internal error"), matchOf(15, "Chat start fails"), matchOf(21, "Internal error on start")];
const commentUrl = (number: number): string => `https://github.com/${REPOSITORY}/issues/${String(number)}#issuecomment-1`;

/**
 * A desk whose owner answers `answers` in turn; its poster and searcher only record. `loggedIn` stands for `gh auth
 * status`, `found` for what the search finds (an Error: the search fails).
 */
function fakeDesk(answers: BrokerAnswer[], options: FakeOptions = {}): Fake {
  const queue = [...answers];
  const fake: Omit<Fake, "desk"> = { asked: [], posted: [], comments: [], searches: [], reads: [], notes: [], record: options.record ?? RECORD, noteFails: options.noteFails ?? false };
  const found = options.found ?? [];
  const desk: BugReportDesk = {
    repository: options.repository === undefined ? REPOSITORY : options.repository,
    known: async () => Promise.resolve(KNOWN),
    versions: () => VERSIONS,
    ask: async (question) => {
      fake.asked.push(question);
      return Promise.resolve(queue.shift() ?? { state: "expired" });
    },
    poster: {
      loggedIn: async () => Promise.resolve(options.loggedIn ?? true),
      post: async (repository, report) => {
        fake.posted.push({ repository, report });
        return Promise.resolve(ISSUE_URL);
      },
      comment: async (repository, number, report) => {
        fake.comments.push({ repository, number, report });
        return Promise.resolve(commentUrl(number));
      },
    },
    searcher: {
      search: async (repository, words) => {
        fake.searches.push({ repository, words });
        return found instanceof Error ? Promise.reject(found) : Promise.resolve(found);
      },
    },
  };
  return { ...fake, desk };
}

async function run(fake: Fake, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }> {
  const backend = {
    bugReports: fake.desk,
    readFailure: async (machine: string, failureId: string) => {
      fake.reads.push({ machine, failureId });
      return Promise.resolve(fake.record);
    },
    noteFailureIssue: async (machine: string, failureId: string, issue: string, onOwnMachine: boolean) => {
      if (fake.noteFails) return Promise.reject(new Error("peer far-box is unreachable"));
      fake.notes.push({ machine, failureId, issue, onOwnMachine });
      return Promise.resolve();
    },
  } as unknown as CoordinatorBackend;
  const result = await reportBug(backend).handler(args, undefined);
  const [first] = result.content;
  return { text: first?.type === "text" ? first.text : "", isError: result.isError === true };
}

const answered = (option: string, notes?: (string | null)[]): BrokerAnswer => ({ state: "answered", option, ...(notes === undefined ? {} : { notes }) });
const optionsOf = (question: OwnerQuestion | undefined): { label: string; description?: string; preview?: string }[] => question?.questions[0]?.options ?? [];
const previewOf = (question: OwnerQuestion | undefined): string | undefined => optionsOf(question)[0]?.preview;

describe("report_bug drafts and asks the owner", () => {
  it("drafts from a failure record and asks with the whole text as the preview of Send", async () => {
    const fake = fakeDesk([answered(DO_NOT_SEND)]);
    await run(fake, { ...ARGS, machine: "Studio", failureId: RECORD.id });
    expect(fake.reads).toEqual([{ machine: "Studio", failureId: RECORD.id }]);
    expect(fake.asked).toHaveLength(1);
    const [question] = fake.asked;
    expect(optionsOf(question).map((option) => option.label)).toEqual([SEND, DO_NOT_SEND]);
    const preview = previewOf(question) ?? "";
    expect(preview.startsWith(`Title: ${ARGS.title}\n\n`)).toBe(true);
    expect(preview).toContain(ARGS.description);
    expect(preview).toContain("POST /v1/sessions/new");
    expect(preview).toContain("in a project folder");
    expect(preview).not.toContain(HOME);
    expect(preview).not.toContain(HEX_TOKEN);
    expect(optionsOf(question)[1]?.preview).toBeUndefined();
    expect(question?.questions[0]?.question).toContain(REPOSITORY);
  });

  it("drafts from a description alone", async () => {
    const fake = fakeDesk([answered(DO_NOT_SEND)]);
    await run(fake, ARGS);
    expect(fake.reads).toEqual([]);
    expect(previewOf(fake.asked[0])).toContain("Fardesk 4.30.0");
  });

  it("refuses a machine without a failure id, and a failure id without a machine", async () => {
    for (const args of [{ ...ARGS, machine: "Studio" }, { ...ARGS, failureId: RECORD.id }]) {
      const fake = fakeDesk([]);
      expect(await run(fake, args)).toMatchObject({ isError: true });
      expect(fake.asked).toEqual([]);
    }
  });
});

describe("report_bug posts only after Send", () => {
  it("posts once with the poster after Send and answers the issue's address", async () => {
    const fake = fakeDesk([answered(SEND)]);
    const result = await run(fake, ARGS);
    expect(result).toMatchObject({ isError: false });
    expect(result.text).toContain(ISSUE_URL);
    expect(fake.posted).toHaveLength(1);
    expect(fake.posted[0]?.repository).toBe(REPOSITORY);
    expect(reportText(fake.posted[0]?.report ?? { title: "", body: "" })).toBe(previewOf(fake.asked[0]));
  });

  it("posts nothing after Do not send", async () => {
    const fake = fakeDesk([answered(DO_NOT_SEND)]);
    const result = await run(fake, ARGS);
    expect(result.text).toContain("Nothing was posted");
    expect(fake.posted).toEqual([]);
  });

  it("posts nothing when the question ends without an answer, or the owner wants to talk first", async () => {
    for (const answer of [{ state: "expired" } as const, { state: "chat", message: "first tell me more" } as const, { state: "denied" } as const]) {
      const fake = fakeDesk([answer]);
      expect((await run(fake, ARGS)).text).toContain("Nothing was posted");
      expect(fake.posted).toEqual([]);
    }
  });

  it("posts nothing after Send with a note, and hands the note back", async () => {
    const fake = fakeDesk([answered(SEND, ["mention the phone too"])]);
    const result = await run(fake, ARGS);
    expect(result.text).toContain("mention the phone too");
    expect(result.text).toContain("Nothing was posted");
    expect(fake.posted).toEqual([]);
  });
});

describe("a typed edit", () => {
  const EDIT = "Starting a chat fails with internal error on a computer with two Claude homes.";

  it("is scrubbed, asked again with the new text, and posted after Send", async () => {
    const fake = fakeDesk([answered(EDIT), answered(SEND)]);
    await run(fake, ARGS);
    expect(fake.asked).toHaveLength(2);
    expect(previewOf(fake.asked[1])).toBe(`Title: ${ARGS.title}\n\n${EDIT}`);
    expect(fake.posted.map((post) => post.report)).toEqual([{ title: ARGS.title, body: EDIT }]);
  });

  it("with a private value is refused by line, asked again with the text before it, and never reaches the poster", async () => {
    const fake = fakeDesk([answered(`It fails.\nOn ${COMPUTER} it fails.`), answered(SEND)]);
    await run(fake, ARGS);
    expect(fake.asked).toHaveLength(2);
    const again = fake.asked[1];
    expect(again?.questions[0]?.question).toContain("line 4");
    for (const value of PRIVATE_VALUES) expect(JSON.stringify(again).toLowerCase()).not.toContain(value.toLowerCase());
    expect(previewOf(again)).toBe(previewOf(fake.asked[0]));
    expect(fake.posted).toHaveLength(1);
    expect(JSON.stringify(fake.posted)).not.toContain(COMPUTER);
  });

  it("stops asking after a few edits and posts nothing", async () => {
    const fake = fakeDesk(Array.from({ length: 20 }, (_, index) => answered(`${EDIT} (${String(index)})`)));
    const result = await run(fake, ARGS);
    expect(fake.asked.length).toBeLessThan(10);
    expect(result.text).toContain("Nothing was posted");
    expect(fake.posted).toEqual([]);
  });
});

describe("a hit in the Coordinator's own text", () => {
  it("is refused before the owner is asked, by line and without the value", async () => {
    const fake = fakeDesk([answered(SEND)]);
    const result = await run(fake, { ...ARGS, description: `It broke in ${HOME}/notes.` });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("line 3");
    expect(result.text).not.toContain(HOME);
    expect(fake.asked).toEqual([]);
    expect(fake.posted).toEqual([]);
  });
});

describe("without the GitHub command line or a repository", () => {
  it("answers a prefilled new-issue link when gh is not logged in, and asks and posts nothing", async () => {
    const fake = fakeDesk([answered(SEND)], { loggedIn: false });
    const result = await run(fake, ARGS);
    expect(result.isError).toBe(false);
    const link = /https:\/\/github\.com\/\S+/u.exec(result.text)?.[0] ?? "";
    const url = new URL(link);
    expect(`${url.origin}${url.pathname}`).toBe(`https://github.com/${REPOSITORY}/issues/new`);
    expect(url.searchParams.get("title")).toBe(ARGS.title);
    expect(url.searchParams.get("body")).toContain(ARGS.description);
    expect(fake.asked).toEqual([]);
    expect(fake.posted).toEqual([]);
    expect(fake.searches).toEqual([]);
    expect(result.text).toContain("Nothing was searched");
  });

  it("gives the text to copy when no repository is set", async () => {
    const fake = fakeDesk([answered(SEND)], { repository: null });
    const result = await run(fake, ARGS);
    expect(result.text).toContain("No repository is set");
    expect(result.text).toContain("coordinator.bugReports.repository");
    expect(result.text).toContain(`Title: ${ARGS.title}`);
    expect(result.text).toContain(ARGS.description);
    expect(fake.asked).toEqual([]);
    expect(fake.posted).toEqual([]);
    expect(fake.searches).toEqual([]);
  });
});

describe("the search for an open issue about the same thing", () => {
  it("is made once, before the owner is asked, with a few words of the title", async () => {
    const fake = fakeDesk([answered(DO_NOT_SEND)]);
    const result = await run(fake, ARGS);
    expect(fake.searches).toEqual([{ repository: REPOSITORY, words: ["chat", "fails", "internal", "error"] }]);
    expect(optionsOf(fake.asked[0]).map((option) => option.label)).toEqual([SEND, DO_NOT_SEND]);
    expect(result.text).toContain("No open issue about the same thing was found");
  });

  it("offers Add to #N for the first two matches next to Send and Do not send, names them, and still shows the whole text once", async () => {
    const fake = fakeDesk([answered(DO_NOT_SEND)], { found: MATCHES });
    await run(fake, ARGS);
    const [question] = fake.asked;
    const options = optionsOf(question);
    expect(options.map((option) => option.label)).toEqual([SEND, addTo(12), addTo(15), DO_NOT_SEND]);
    const text = question?.questions[0]?.question ?? "";
    expect(text).toContain("#12 \"New chat fails with internal error\"");
    expect(text).toContain("#15 \"Chat start fails\"");
    expect(text).not.toContain("#21");
    expect(options[1]?.description).toContain("one comment on #12");
    expect(options.filter((option) => option.preview !== undefined)).toHaveLength(1);
    expect(previewOf(question)?.startsWith(`Title: ${ARGS.title}\n\n`)).toBe(true);
  });

  it("posts the same checked text as one comment on the match after Add to #N, and no new issue", async () => {
    const fake = fakeDesk([answered(addTo(15))], { found: MATCHES });
    const result = await run(fake, ARGS);
    expect(result.isError).toBe(false);
    expect(fake.posted).toEqual([]);
    expect(fake.comments).toHaveLength(1);
    expect(fake.comments[0]?.repository).toBe(REPOSITORY);
    expect(fake.comments[0]?.number).toBe(15);
    expect(reportText(fake.comments[0]?.report ?? { title: "", body: "" })).toBe(previewOf(fake.asked[0]));
    expect(result.text).toContain(commentUrl(15));
  });

  it("still posts a new issue after Send when matches were offered", async () => {
    const fake = fakeDesk([answered(SEND)], { found: MATCHES });
    await run(fake, ARGS);
    expect(fake.posted).toHaveLength(1);
    expect(fake.comments).toEqual([]);
  });

  it("posts nothing after Do not send, an unanswered question, or Add to #N with a note", async () => {
    for (const answer of [answered(DO_NOT_SEND), { state: "expired" } as const, answered(addTo(12), ["say it happens daily"])]) {
      const fake = fakeDesk([answer], { found: MATCHES });
      expect((await run(fake, ARGS)).text).toContain("Nothing was posted");
      expect(fake.posted).toEqual([]);
      expect(fake.comments).toEqual([]);
    }
  });

  it("checks a typed text again and keeps offering the matches; the comment carries the new text", async () => {
    const edit = "Starting a chat fails with internal error after an update.";
    const fake = fakeDesk([answered(`On ${COMPUTER} it fails.`), answered(edit), answered(addTo(12))], { found: MATCHES });
    await run(fake, ARGS);
    expect(fake.asked).toHaveLength(3);
    expect(fake.asked[1]?.questions[0]?.question).toContain("line 3");
    for (const question of fake.asked) expect(optionsOf(question).map((option) => option.label)).toEqual([SEND, addTo(12), addTo(15), DO_NOT_SEND]);
    expect(fake.searches).toHaveLength(1);
    expect(fake.comments.map((comment) => comment.report)).toEqual([{ title: ARGS.title, body: edit }]);
  });

  it("stops after the same number of rounds and posts nothing", async () => {
    const fake = fakeDesk(Array.from({ length: 20 }, (_, index) => answered(`Another text (${String(index)})`)), { found: MATCHES });
    expect((await run(fake, ARGS)).text).toContain("Nothing was posted");
    expect(fake.asked).toHaveLength(MAX_ROUNDS);
    expect(fake.comments).toEqual([]);
  });

  it("goes on as if nothing was found when the search fails, and the answer says it could not be made", async () => {
    const fake = fakeDesk([answered(SEND)], { found: new Error("HTTP 502") });
    const result = await run(fake, ARGS);
    expect(result.isError).toBe(false);
    expect(optionsOf(fake.asked[0]).map((option) => option.label)).toEqual([SEND, DO_NOT_SEND]);
    expect(fake.posted).toHaveLength(1);
    expect(result.text).toContain("could not be made");
  });
});

describe("a failure record and its issue", () => {
  const FROM_RECORD = { ...ARGS, machine: "far-box", failureId: RECORD.id };
  const NOTED = `https://github.com/${REPOSITORY}/issues/9`;

  it("notes the new issue's address on the record it was built from", async () => {
    const fake = fakeDesk([answered(SEND)]);
    const result = await run(fake, FROM_RECORD);
    expect(fake.notes).toEqual([{ machine: "far-box", failureId: RECORD.id, issue: ISSUE_URL, onOwnMachine: false }]);
    expect(result.text).toContain(`now notes ${ISSUE_URL}`);
  });

  it("notes the matched issue's address after a comment there", async () => {
    const fake = fakeDesk([answered(addTo(12))], { found: MATCHES });
    await run(fake, FROM_RECORD);
    expect(fake.notes).toEqual([{ machine: "far-box", failureId: RECORD.id, issue: MATCHES[0]?.url, onOwnMachine: false }]);
  });

  it("notes on this machine a record that was found here", async () => {
    const fake = fakeDesk([answered(SEND)], { record: { ...RECORD, foundOn: "local-mac, not far-box" } });
    await run(fake, FROM_RECORD);
    expect(fake.notes[0]?.onOwnMachine).toBe(true);
  });

  it("notes nothing for a report without a record, or when nothing was posted", async () => {
    const plain = fakeDesk([answered(SEND)]);
    await run(plain, ARGS);
    const declined = fakeDesk([answered(DO_NOT_SEND)]);
    await run(declined, FROM_RECORD);
    expect([...plain.notes, ...declined.notes]).toEqual([]);
  });

  it("says so when the record cannot note the issue, and the post still counts", async () => {
    const fake = fakeDesk([answered(SEND)], { noteFails: true });
    const result = await run(fake, FROM_RECORD);
    expect(result.isError).toBe(false);
    expect(result.text).toContain(ISSUE_URL);
    expect(result.text).toContain("could not note the issue");
    expect(result.text).toContain("unreachable");
  });

  it("a record that already names an issue is not searched again: the owner is asked only whether to add a comment there", async () => {
    const fake = fakeDesk([answered(addTo(9))], { record: { ...RECORD, issue: NOTED }, found: MATCHES });
    const result = await run(fake, FROM_RECORD);
    expect(fake.searches).toEqual([]);
    const [question] = fake.asked;
    expect(question?.questions[0]?.question).toContain(`already reported in ${NOTED}`);
    expect(optionsOf(question).map((option) => option.label)).toEqual([addTo(9), DO_NOT_SEND]);
    expect(previewOf(question)?.startsWith(`Title: ${ARGS.title}\n\n`)).toBe(true);
    expect(fake.posted).toEqual([]);
    expect(fake.comments.map((comment) => [comment.repository, comment.number])).toEqual([[REPOSITORY, 9]]);
    expect(result.text).toContain("already reported");
    expect(fake.notes).toEqual([]);
  });

  it("a record that already names an issue: Do not send posts nothing", async () => {
    const fake = fakeDesk([answered(DO_NOT_SEND)], { record: { ...RECORD, issue: NOTED } });
    expect((await run(fake, FROM_RECORD)).text).toContain("Nothing was posted");
    expect([...fake.posted, ...fake.comments]).toEqual([]);
  });

  it("a record that already names an issue, without the command line: the address to add the text himself, nothing posted", async () => {
    const fake = fakeDesk([answered(addTo(9))], { record: { ...RECORD, issue: NOTED }, loggedIn: false });
    const result = await run(fake, FROM_RECORD);
    expect(result.text).toContain(`already reported in ${NOTED}`);
    expect(result.text).toContain("nothing was posted");
    expect(result.text).toContain(ARGS.description);
    expect(result.text).not.toContain("/issues/new");
    expect([...fake.asked, ...fake.posted, ...fake.comments, ...fake.searches]).toEqual([]);
  });

  it("a record whose issue is no issue address this tool can comment on: nothing asked, nothing posted", async () => {
    const fake = fakeDesk([answered(SEND)], { record: { ...RECORD, issue: "https://example.com/somewhere" } });
    const result = await run(fake, FROM_RECORD);
    expect(result.text).toContain("Nothing was posted");
    expect([...fake.asked, ...fake.posted, ...fake.comments, ...fake.searches]).toEqual([]);
  });
});

describe("the Coordinator's instructions and the feature", () => {
  it("say when to use report_bug and that a report never holds the owner's values", () => {
    for (const fullTools of [false, true]) {
      const prompt = coordinatorSystemPrompt({ fullTools, mayApprove: false });
      expect(prompt).toContain("report_bug");
      expect(prompt).toMatch(/never put names, machine names, addresses, folders, accounts or tokens/iu);
      expect(prompt).toMatch(/only after the owner taps Send/iu);
      expect(prompt).toContain("searches the open issues of the repository");
      expect(prompt).toMatch(/a comment is posted only after the owner taps it/iu);
      expect(prompt).toMatch(/read_failure shows its address/iu);
    }
  });

  it("is listed as bug-reports", () => {
    expect(FEATURES).toContain("bug-reports");
  });
});

describe("the question through the real question gate", () => {
  it("is a question in the Coordinator's chat whose Send option carries the whole text, answered from the phone", async () => {
    const { broker } = setupBroker(60_000);
    const askOwner = askThroughBroker(broker, () => "s1", "/work");
    const text = `Title: T\n\n${Array.from({ length: 40 }, (_, index) => `line ${String(index + 3)} of the report`).join("\n")}`;
    const question: OwnerQuestion = { questions: [{ question: "Post it?", header: "Bug report", multiSelect: false, options: [{ label: SEND, description: "Posts it.", preview: text }, { label: DO_NOT_SEND, description: "Nothing is posted." }] }] };
    const pending = askOwner(question);
    const activity = questionActivitySchema.parse(broker.activities("s1").find((row) => row.kind === "question"));
    expect(activity.state).toBe("pending");
    expect(activity.options).toEqual([SEND, DO_NOT_SEND]);
    expect(activity.questions?.[0]?.optionDetails?.[0]?.preview).toBe(text);
    broker.answer("s1", activity.requestId, SEND);
    expect(await pending).toEqual({ state: "answered", option: SEND });
  });

  it("refuses to ask while the Coordinator has no chat", async () => {
    const { broker } = setupBroker(60_000);
    await expect(askThroughBroker(broker, () => null, "/work")({ questions: [{ question: "q", multiSelect: false, options: [{ label: SEND }] }] })).rejects.toThrow(/no chat/u);
    expect(broker.activities("s1")).toEqual([]);
    expect(askInput).toBeDefined();
  });
});

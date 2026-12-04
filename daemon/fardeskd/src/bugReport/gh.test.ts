// The poster and the searcher of a bug report (feature "bug-reports", #219): the GitHub command line, asked whether it is
// logged in (`gh auth status`, read only), searched for open issues (`gh search issues`, read only), and told to create one
// issue or one comment with the text on its standard input. The tests give it fake commands: no test ever runs gh.
import { describe, expect, it } from "vitest";
import { MAX_TITLE_CHARS, reportText } from "./build.js";
import { createGhPoster, createGhSearcher, issueOf, newIssueLink, MAX_LINK_CHARS } from "./gh.js";
import { MAX_SEARCH_RESULTS } from "./search.js";

type Call = { command: string; args: string[]; input?: string };

function fakeCommands(outcome: { auth: "ok" | "fails"; post?: string | Error }): { calls: Call[]; poster: ReturnType<typeof createGhPoster> } {
  const calls: Call[] = [];
  const poster = createGhPoster({
    run: async (command, args) => {
      calls.push({ command, args });
      return outcome.auth === "ok" ? Promise.resolve("Logged in") : Promise.reject(new Error("You are not logged into any GitHub hosts."));
    },
    runWithInput: async (command, args, input) => {
      calls.push({ command, args, input });
      const { post } = outcome;
      return post instanceof Error ? Promise.reject(post) : Promise.resolve(post ?? "");
    },
  });
  return { calls, poster };
}

const REPORT = { title: "A title", body: "The body\nof two lines" };

describe("the GitHub command line poster", () => {
  it("is logged in when gh auth status succeeds, and not when it fails or is missing", async () => {
    expect(await fakeCommands({ auth: "ok" }).poster.loggedIn()).toBe(true);
    const out = fakeCommands({ auth: "fails" });
    expect(await out.poster.loggedIn()).toBe(false);
    expect(out.calls).toEqual([{ command: "gh", args: ["auth", "status"] }]);
  });

  it("creates one issue in the repository with the title, the body on standard input, and answers its address", async () => {
    const { calls, poster } = fakeCommands({ auth: "ok", post: "\nhttps://github.com/example-owner/example-repo/issues/7\n" });
    expect(await poster.post("example-owner/example-repo", REPORT)).toBe("https://github.com/example-owner/example-repo/issues/7");
    expect(calls).toEqual([{ command: "gh", args: ["issue", "create", "--repo", "example-owner/example-repo", "--title", "A title", "--body-file", "-"], input: REPORT.body }]);
  });

  it("fails with the command's own words when gh cannot post", async () => {
    const { poster } = fakeCommands({ auth: "ok", post: new Error("HTTP 404: Not Found") });
    await expect(poster.post("example-owner/example-repo", REPORT)).rejects.toThrow(/could not post.*HTTP 404/u);
  });
});

describe("a comment on an open issue", () => {
  it("adds the whole checked text as one comment on that issue, body on standard input, and answers the comment's address", async () => {
    const { calls, poster } = fakeCommands({ auth: "ok", post: "https://github.com/example-owner/example-repo/issues/12#issuecomment-99\n" });
    expect(await poster.comment("example-owner/example-repo", 12, REPORT)).toBe("https://github.com/example-owner/example-repo/issues/12#issuecomment-99");
    expect(calls).toEqual([{ command: "gh", args: ["issue", "comment", "12", "--repo", "example-owner/example-repo", "--body-file", "-"], input: reportText(REPORT) }]);
  });

  it("fails with the command's own words when gh cannot comment", async () => {
    const { poster } = fakeCommands({ auth: "ok", post: new Error("HTTP 403: locked") });
    await expect(poster.comment("example-owner/example-repo", 12, REPORT)).rejects.toThrow(/could not post.*HTTP 403/u);
  });
});

describe("the GitHub command line searcher", () => {
  const REPO = "example-owner/example-repo";
  const issue = (number: number, title: string): { number: number; title: string; url: string } => ({ number, title, url: `https://github.com/${REPO}/issues/${String(number)}` });

  function searcherWith(output: string | Error): { calls: Call[]; searcher: ReturnType<typeof createGhSearcher> } {
    const calls: Call[] = [];
    const searcher = createGhSearcher({
      run: async (command, args) => {
        calls.push({ command, args });
        return output instanceof Error ? Promise.reject(output) : Promise.resolve(output);
      },
    });
    return { calls, searcher };
  }

  it("only reads: one gh search issues call for open issues of the repository, matched in titles, a handful, number title and address", async () => {
    const { calls, searcher } = searcherWith(JSON.stringify([issue(12, "Chat fails"), issue(15, "Chat fails again")]));
    expect(await searcher.search(REPO, ["chat", "fails"])).toEqual([issue(12, "Chat fails"), issue(15, "Chat fails again")]);
    expect(calls).toEqual([{ command: "gh", args: ["search", "issues", "--repo", REPO, "--state", "open", "--match", "title", "--limit", String(MAX_SEARCH_RESULTS), "--json", "number,title,url", "--", "chat", "fails"] }]);
  });

  it("keeps only issues of that repository, each title on one line and cut short", async () => {
    const long = `First line\nsecond ${"word ".repeat(100)}`;
    const other = { number: 3, title: "Elsewhere", url: "https://github.com/someone/else/issues/3" };
    const found = await searcherWith(JSON.stringify([other, issue(4, long), { number: 5, title: "no address" }])).searcher.search(REPO, ["chat"]);
    expect(found.map((entry) => entry.number)).toEqual([4]);
    expect(found[0]?.title).not.toContain("\n");
    expect(found[0]?.title.length).toBeLessThanOrEqual(MAX_TITLE_CHARS + "...".length);
  });

  it("fails when gh fails or answers something else than the list", async () => {
    await expect(searcherWith(new Error("HTTP 502")).searcher.search(REPO, ["chat"])).rejects.toThrow(/HTTP 502/u);
    await expect(searcherWith("not json").searcher.search(REPO, ["chat"])).rejects.toThrow(/unexpected/u);
    await expect(searcherWith(JSON.stringify({ items: [] })).searcher.search(REPO, ["chat"])).rejects.toThrow(/unexpected/u);
  });
});

describe("an issue's address", () => {
  it("names its repository and number, and nothing else is one", () => {
    expect(issueOf("https://github.com/example-owner/example-repo/issues/12")).toEqual({ repository: "example-owner/example-repo", number: 12 });
    for (const text of ["https://github.com/example-owner/example-repo/pull/12", "https://example.com/a/b/issues/1", "https://github.com/a/b/issues/12#issuecomment-1", "github.com/a/b/issues/1", "https://github.com/a/b/issues/0x1"]) {
      expect(issueOf(text)).toBeNull();
    }
  });
});

describe("the new-issue link", () => {
  it("opens the repository's new-issue form with the title and the body filled in", () => {
    const url = new URL(newIssueLink("example-owner/example-repo", REPORT));
    expect(`${url.origin}${url.pathname}`).toBe("https://github.com/example-owner/example-repo/issues/new");
    expect(url.searchParams.get("title")).toBe(REPORT.title);
    expect(url.searchParams.get("body")).toBe(REPORT.body);
  });

  it("cuts a long body so the link stays short enough to open, and says so in the body", () => {
    const long = { title: "T", body: "word ".repeat(5000) };
    const link = newIssueLink("example-owner/example-repo", long);
    expect(link.length).toBeLessThanOrEqual(MAX_LINK_CHARS);
    expect(new URL(link).searchParams.get("body")).toContain("cut");
  });
});

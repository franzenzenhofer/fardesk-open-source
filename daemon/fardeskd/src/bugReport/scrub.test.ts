// The scrubber of a bug report (feature "bug-reports", #219, round 15 row 4.1): it knows this computer's names, addresses,
// user, home, paired devices, peers, Claude homes and chat folders, plus the shapes of private values (tailnet addresses,
// home paths, tokens), and refuses a text on a hit, naming the line and never the value.
import { describe, expect, it } from "vitest";
import { HEX_TOKEN, KEY_TOKEN } from "../../test/support/plantedSecrets.js";
import { secretSamples } from "../../test/support/secretSamples.js";
import { COMPUTER, DEVICE, FOLDER, HOME, HOME_NAME, KNOWN, OUTSIDE_FOLDER, PEER, PRIVATE_VALUES, PROJECT, TAILNET_ADDRESS, LOCAL_ADDRESS, USER } from "../../test/support/fakeComputer.js";
import { NO_KNOWN_VALUES, refusalText, scrub } from "./scrub.js";
import type { ScrubHit } from "./scrub.js";

const CLEAN_REPORT = [
  "Title: A new chat fails to start with internal error",
  "",
  "On a computer with two Claude homes, a new chat in a project folder failed with \"internal error\".",
  "The daemon answered POST /v1/sessions/new with 500 internal (failure record f-0123456789abcdef).",
  "Versions: Fardesk 4.30.0, Node v24.11.0, darwin arm64, claude 2.1.30, codex 0.170.0.",
  "Addresses are shown as 100.64.0.x; a home path as /Users/dev; see https://example.com/docs.",
  "It happened on the studio computer and on the phone (iPhone, iOS 27).",
].join("\n");

const hitsOf = (text: string): ScrubHit[] => {
  const result = scrub(text, KNOWN);
  return result.clean ? [] : result.hits;
};
const linesOf = (text: string): number[] => [...new Set(hitsOf(text).map((hit) => hit.line))];
const textOf = (...lines: string[]): string => lines.join("\n");

describe("the scrubber refuses a private value, on its line", () => {
  const table: { name: string; line: string; what: RegExp }[] = [
    { name: "a home path", line: `It failed in ${HOME}/notes`, what: /home path/u },
    { name: "a tailnet address", line: `The hub at ${TAILNET_ADDRESS} did not answer`, what: /tailnet address/u },
    { name: "a local address of this computer", line: `bound to ${LOCAL_ADDRESS}:4780`, what: /address/u },
    { name: "the computer's name", line: `On ${COMPUTER} it failed`, what: /this computer's name/u },
    { name: "the computer's name in capitals", line: `ON ${COMPUTER.toUpperCase()} IT FAILED`, what: /this computer's name/u },
    { name: "a paired device's name", line: `The ${DEVICE} showed nothing`, what: /paired device/u },
    { name: "a peer's name", line: `the peer ${PEER} answered 502`, what: /peer/u },
    { name: "the user name", line: `logged in as ${USER}`, what: /user name/u },
    { name: "a Claude home", line: `the home ${HOME_NAME} has no hooks`, what: /Claude home/u },
    { name: "a token of hex characters", line: `token ${HEX_TOKEN} was sent`, what: /token/u },
    { name: "a key-shaped run", line: `the key ${KEY_TOKEN} is wrong`, what: /token/u },
    { name: "a chat's folder outside the home", line: `cwd ${OUTSIDE_FOLDER}`, what: /folder/u },
    { name: "the name of a chat's folder", line: `the project ${PROJECT} broke`, what: /folder/u },
  ];
  for (const { name, line, what } of table) {
    it(`refuses ${name}`, () => {
      const text = textOf("Title: a failure", "", line, "The end.");
      const hits = hitsOf(text);
      expect(hits.map((hit) => hit.line)).toContain(3);
      expect(hits.every((hit) => hit.line === 3)).toBe(true);
      expect(hits.some((hit) => what.test(hit.what))).toBe(true);
      const refusal = refusalText(hits).toLowerCase();
      expect(refusal).toContain("line 3");
      for (const value of PRIVATE_VALUES) expect(refusal).not.toContain(value.toLowerCase());
      expect(refusal).not.toContain(HEX_TOKEN);
      expect(refusal).not.toContain(KEY_TOKEN.toLowerCase());
    });
  }

  it("refuses the shapes of private values without knowing the computer", () => {
    const other = ["", "home", "someone-else"].join("/");
    const text = textOf(`path ${other}/x`, `address ${["100", "101", "3", "4"].join(".")}`, `token ${HEX_TOKEN}`, "mail to person@" + "example.org.invalid", `see ${["box", "tail1234", "ts", "net"].join(".")}`);
    const result = scrub(text, NO_KNOWN_VALUES);
    expect(result.clean).toBe(false);
    expect(result.clean ? [] : [...new Set(result.hits.map((hit) => hit.line))]).toEqual([1, 2, 3, 4, 5]);
  });

  it("names every line with a hit, in order, once per line and kind", () => {
    const text = textOf(`${COMPUTER} and ${COMPUTER}`, "fine", `${PEER} at ${TAILNET_ADDRESS}`);
    expect(linesOf(text)).toEqual([1, 3]);
    expect(hitsOf(text).filter((hit) => hit.line === 1)).toHaveLength(1);
  });
});

describe("the scrubber passes a clean text", () => {
  it("passes a report in general words, with versions, routes, a record id and the neutral forms", () => {
    expect(scrub(CLEAN_REPORT, KNOWN)).toEqual({ clean: true });
  });

  it("passes an empty text", () => {
    expect(scrub("", KNOWN)).toEqual({ clean: true });
  });
});

describe("a value split over two lines", () => {
  it("is refused on both lines, inside a word and between two words", () => {
    const half = Math.floor(COMPUTER.length / 2);
    expect(linesOf(textOf("Title: x", `it failed on ${COMPUTER.slice(0, half)}`, `${COMPUTER.slice(half)} today`))).toEqual([2, 3]);
    expect(linesOf(textOf(`the folder ${HOME}/dev/`, `${PROJECT} is gone`))).toEqual(expect.arrayContaining([1, 2]));
    expect(linesOf(textOf(`device ${DEVICE}`, "Phone"))).toContain(1);
  });

  it("is no hit when the two lines only end and start with ordinary words", () => {
    expect(scrub(textOf("the start of a", "line that goes on"), KNOWN)).toEqual({ clean: true });
  });
});

describe("the rule for a name inside a longer word", () => {
  // Rule: a name that is a common word (Studio, Phone, iPhone, Mac, ...) tells nothing about the owner and is never a
  // hit, alone or inside a word. Any other name of 4 or more characters is a hit anywhere, also inside a longer word; a
  // name of 2 or 3 characters only as a whole word, as in the repository's own text check.
  it("never takes a common word for a name, alone or inside a longer word", () => {
    expect(scrub(textOf("the Studio app", "two studios", "the Phone and the iPhone"), KNOWN)).toEqual({ clean: true });
  });

  it("takes any other name of four or more characters also inside a longer word", () => {
    expect(linesOf(`the ${COMPUTER}s were down`)).toEqual([1]);
    expect(linesOf(`pre${PEER}post`)).toEqual([1]);
  });

  it("takes a short name only as a whole word", () => {
    const known = { ...NO_KNOWN_VALUES, peerNames: ["q7"] };
    expect(scrub("the peer q7 was down", known).clean).toBe(false);
    expect(scrub("the field q7x and aq7 are fine", known)).toEqual({ clean: true });
  });

  // #267: a chat folder under the home's hidden local-data folder made "state" private, and every report that said
  // "state" (or "statement") was refused. A folder part is a hit only as a whole word; plain folder words never.
  it("takes a part of a chat folder only as a whole word, and never a plain folder word", () => {
    const known = { ...NO_KNOWN_VALUES, homePaths: [HOME], folders: [`${HOME}/.local/state/${PROJECT}`, `${HOME}/work/marlowe`] };
    expect(scrub("the state of the chat, a statement, the cache and the config", known)).toEqual({ clean: true });
    expect(scrub("the marlowes and premarlowe are fine", known)).toEqual({ clean: true });
    expect(scrub("the marlowe chat failed", known).clean).toBe(false);
    expect(scrub(`the ${PROJECT} chat failed`, known).clean).toBe(false);
  });

  it("says where on the line the value starts and how long it is, never the value (#267)", () => {
    const hits = hitsOf(textOf("clean", `it broke on ${COMPUTER} today`));
    expect(refusalText(hits)).toContain(`line 2: this computer's name (column 13, ${String(COMPUTER.length)} characters)`);
  });

  it("refuses a home path whose account only starts with the user name, and a file inside a chat folder", () => {
    expect(linesOf(`${HOME}x/notes`)).toEqual([1]);
    expect(linesOf(`the file ${FOLDER}/src/app.ts`)).toEqual([1]);
  });
});

describe("the refusal", () => {
  it("names each line and what was found there, never the value", () => {
    const hits = hitsOf(textOf("clean", `on ${COMPUTER}`, `in ${HOME}`));
    const refusal = refusalText(hits);
    expect(refusal).toMatch(/line 2: this computer's name/u);
    expect(refusal).toMatch(/line 3: a home path/u);
    expect(refusal).toContain("general words");
    for (const value of PRIVATE_VALUES) expect(refusal.toLowerCase()).not.toContain(value.toLowerCase());
  });
});

describe("the scrubber and the failure redaction agree on secrets (#335)", () => {
  it.each(secretSamples())("refuses $name", ({ text }) => {
    const result = scrub(text, NO_KNOWN_VALUES);
    expect(result.clean ? [] : result.hits.map((hit) => hit.what)).toContain("a token or key");
  });
});

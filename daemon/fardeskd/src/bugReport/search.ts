// Before the owner is asked about a bug report (feature "bug-reports", #219), the open issues of the repository are searched
// for one about the same thing. Only a few plain words of the title are used, and they go through the same check as the
// report (scrub.ts) because the search text leaves the computer too: a hit means no search. A search that cannot be made
// counts as "nothing found"; the answer says so. The searcher is the GitHub command line (gh.ts); tests give a fake.
import { scrub } from "./scrub.js";
import type { KnownValues, ScrubHit } from "./scrub.js";

/** How many words of the title the search uses: the longest ones. */
export const MAX_SEARCH_WORDS = 4;
/** How many open issues a search answers at most. */
export const MAX_SEARCH_RESULTS = 5;
/** A word shorter than this says too little to search with. */
const MIN_WORD_CHARS = 3;
/** Words that say nothing about the bug; also the search operators, so a title can never form one. */
const FILLER = new Set([
  "the", "and", "not", "with", "for", "from", "into", "onto", "when", "while", "after", "before", "then", "than", "that",
  "this", "these", "those", "there", "here", "its", "are", "was", "were", "been", "being", "has", "have", "had", "does",
  "did", "doesn", "didn", "isn", "can", "cannot", "won", "will", "would", "should", "could", "but", "all", "any", "some",
  "only", "also", "still", "again", "just", "very", "too", "fardesk",
]);

/** One open issue as the searcher answers it: its number, its title (one line) and its address. */
export type IssueMatch = { number: number; title: string; url: string };
/** Searches the open issues of a repository by words; tests replace it by a fake: no test searches GitHub. */
export type BugReportSearcher = { search(repository: string, words: string[]): Promise<IssueMatch[]> };
/** The matches (none when nothing was searched or found) and one sentence for the Coordinator about the search. */
export type SearchOutcome = { matches: IssueMatch[]; note: string };

/** The few longest plain words of the title, lower case, in title order: no numbers, no filler, no repeats. */
export function searchWords(title: string): string[] {
  const words = [...new Set(title.toLowerCase().split(/[^\p{L}\p{N}]+/u))].filter((word) => word.length >= MIN_WORD_CHARS && /\p{L}/u.test(word) && !FILLER.has(word));
  const longest = new Set(words.toSorted((a, b) => b.length - a.length).slice(0, MAX_SEARCH_WORDS));
  return words.filter((word) => longest.has(word));
}

const kindsOf = (hits: readonly ScrubHit[]): string => [...new Set(hits.map((hit) => hit.what))].join(", ");

/** The matches by number and address only: their titles were written by anybody and are never handed to the Coordinator. */
const named = (matches: readonly IssueMatch[]): string => matches.map((match) => `#${String(match.number)} ${match.url}`).join(", ");

/** Searches once; nothing leaves the computer when the words hold a private value or there are none. */
export async function lookForIssues(searcher: BugReportSearcher, repository: string, title: string, known: KnownValues): Promise<SearchOutcome> {
  const words = searchWords(title);
  if (words.length === 0) return { matches: [], note: "No open issues were searched for: the title has no plain words to search with." };
  const checked = scrub(words.join(" "), known);
  if (!checked.clean) return { matches: [], note: `No open issues were searched for: the search words held a private value (${kindsOf(checked.hits)}), and they would have left this computer.` };
  let found: IssueMatch[];
  try {
    found = await searcher.search(repository, words);
  } catch (error) {
    return { matches: [], note: `The search for open issues about the same thing could not be made (${error instanceof Error ? error.message : String(error)}), so the owner was asked as if none was found.` };
  }
  const matches = found.filter((match, index) => found.findIndex((other) => other.number === match.number) === index).slice(0, MAX_SEARCH_RESULTS);
  if (matches.length === 0) return { matches, note: `No open issue about the same thing was found in ${repository} (searched the titles for: ${words.join(" ")}).` };
  return { matches, note: `The search found open issues in ${repository} that may be about the same thing: ${named(matches)}.` };
}

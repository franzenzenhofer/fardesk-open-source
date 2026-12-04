// A made-up computer for the bug report tests (feature "bug-reports", #219): what the scrubber knows of it. Every value is
// put together when the test runs, so no tracked file holds a home path, an address or a name of this shape.
import type { KnownValues } from "../../src/bugReport/scrub.js";

export const USER = ["tamsin", "q"].join("");
export const HOME = ["", "Users", USER].join("/");
export const COMPUTER = ["Kestrel", "wick"].join("");
export const HOST = `${COMPUTER.toLowerCase()}-host`;
export const DEVICE = ["Vorpal", "ina"].join("");
export const PEER = ["Grubble", "stone"].join("");
export const HOME_NAME = [".claude", "zephyrine"].join("-");
export const CLAUDE_HOME = `${HOME}/${HOME_NAME}`;
export const PROJECT = ["quandary", "site"].join("-");
export const FOLDER = `${HOME}/dev/${PROJECT}`;
export const OTHER_PROJECT = ["brindle", "works"].join("");
export const OUTSIDE_FOLDER = ["", "Volumes", "Archive", OTHER_PROJECT].join("/");
/** A tailnet address in the documentation form the export gate accepts. */
export const TAILNET_ADDRESS = ["100", "64", "0", "7"].join(".");
/** A local address from the documentation range. */
export const LOCAL_ADDRESS = ["192", "0", "2", "44"].join(".");

export const KNOWN: KnownValues = {
  computerNames: [COMPUTER, HOST],
  addresses: [TAILNET_ADDRESS, LOCAL_ADDRESS],
  userNames: [USER],
  homePaths: [HOME],
  deviceNames: [`${DEVICE} Phone`],
  peerNames: [PEER, "Studio"],
  claudeHomes: [CLAUDE_HOME, HOME_NAME],
  folders: [FOLDER, OUTSIDE_FOLDER],
};

/** Every value above that must never be in a refusal or a report. */
export const PRIVATE_VALUES = [USER, HOME, COMPUTER, HOST, DEVICE, PEER, HOME_NAME, PROJECT, OTHER_PROJECT, TAILNET_ADDRESS, LOCAL_ADDRESS];

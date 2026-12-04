// What a production daemon hands its agents: the real runner of the chats Fardesk starts itself. The command line
// (src/cli/bin.ts) takes it from here, so no file outside src/agents names an agent folder.
export { createRealOwned } from "./claude/service/ownedFactory.js";

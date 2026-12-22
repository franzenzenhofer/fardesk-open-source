// GET /v1/hub/member-network: a member asks its hub which computers there are, for `fardeskd network` on that member.
// Read only, and less than the member may already do (open a pairing window, memberPair.ts): names, addresses, online or
// not, and how many chats work or wait. No token, no chat title, no link.
import type { Config } from "../config/config.js";
import type { Logger } from "../core/log.js";
import { localAddress } from "../server/context.js";
import type { App } from "../server/context.js";
import type { Hub } from "./hub.js";
import { admitMember } from "./memberAdmission.js";
import { MEMBER_NETWORK_PATH, networkOf } from "./networkShape.js";

export function registerMemberNetworkRoute(app: App, hub: Hub, config: Config, log: Logger): void {
  app.get(MEMBER_NETWORK_PATH, (c) => {
    admitMember(config, c, log);
    return c.json(networkOf(hub.state(), config.peers, localAddress(c)));
  });
}

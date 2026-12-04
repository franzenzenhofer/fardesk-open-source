// The master token (config.token) as the daemon holds it: comparable in constant time, replaceable without a restart.
import { timingSafeEqual } from "node:crypto";
import { newTokenHex, sha256 } from "./tokenCrypto.js";

export type MasterToken = {
  matches: (presented: string) => boolean;
  /** Makes this token the master token. */
  replace: (token: string) => void;
};

/** The only place a master token is made: `fardeskd init` and `rotate-token` both call it. */
export const newMasterToken = newTokenHex;

export function createMasterToken(initial: string): MasterToken {
  let current = sha256(initial);
  return {
    matches: (presented) => presented !== "" && timingSafeEqual(sha256(presented), current),
    replace(token): void {
      current = sha256(token);
    },
  };
}

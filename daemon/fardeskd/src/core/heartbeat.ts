// The standard ws heartbeat: a protocol-level ping every period; a socket that stays silent for several pings in a row
// is half-open (a phone that left the network, a peer that vanished) and is terminated.
import type { WebSocket } from "ws";

const NO_BEAT = (): void => undefined;

/**
 * Pings that may go unanswered before the socket is terminated. On a bad mobile network a pong can be late or lost for
 * 10-60 s while the link is still alive: with a 20 s period, 2 tolerated misses end the socket after about 60-80 s of silence.
 */
export const MISSED_PONGS_TOLERATED = 2;

/** Starts the heartbeat for `ws`; it stops with the socket. `onBeat` runs after each ping that was sent. */
export function startHeartbeat(ws: WebSocket, periodMs: number, onBeat: () => void = NO_BEAT): void {
  let answered = true;
  let missed = 0;
  ws.on("pong", () => {
    answered = true;
  });
  const timer = setInterval(() => {
    missed = answered ? 0 : missed + 1;
    if (missed > MISSED_PONGS_TOLERATED) {
      ws.terminate();
      return;
    }
    answered = false;
    ws.ping();
    onBeat();
  }, periodMs);
  ws.once("close", () => {
    clearInterval(timer);
  });
}

// The shared list of made-up secrets (test/fixtures/secrets/samples.json): the app's cleaner is tested with the same list.
import { readFileSync } from "node:fs";
import { z } from "zod";
import { fixturePath } from "./env.js";

const samplesSchema = z.object({ samples: z.array(z.object({ name: z.string(), prefix: z.string(), pieces: z.array(z.string()).min(1) })) });

export type SecretSample = { name: string; text: string; pieces: string[] };

/** Each sample as the line a cleaner gets: the secret between ordinary words. */
export function secretSamples(): SecretSample[] {
  const { samples } = samplesSchema.parse(JSON.parse(readFileSync(fixturePath("secrets", "samples.json"), "utf8")));
  return samples.map(({ name, prefix, pieces }) => ({ name, text: `refused: ${prefix}${pieces.join("")} at the start`, pieces }));
}

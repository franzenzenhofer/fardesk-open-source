// Hand-made tar archives for the tests of the update package check: entries of any kind, pax and GNU long-name headers,
// and sizes a header states without the bytes behind them. Real tar cannot write most of these on purpose.
import { gzipSync } from "node:zlib";

const BLOCK = 512;

export type TarEntry = {
  name: string;
  /** The tar type flag: "0" a file, "5" a folder, "2" a symbolic link, "x" a pax header, "L" a GNU long name, ... */
  type?: string;
  body?: string | Buffer;
  /** The size the header states; by default the body's length. */
  size?: number;
  linkName?: string;
  /** The mode bits; folders 755 and files 644 by default. */
  mode?: number;
  /** POSIX "ustar\0" (default) or the GNU magic "ustar  \0". */
  magic?: "posix" | "gnu";
};

function put(header: Buffer, offset: number, length: number, text: string): void {
  header.write(text.slice(0, length), offset, "latin1");
}

const octal = (value: number, digits: number): string => `${value.toString(8).padStart(digits, "0")}\0`;

/** One header block with a correct checksum. */
export function tarHeader(entry: TarEntry): Buffer {
  const header = Buffer.alloc(BLOCK);
  const body = entry.body === undefined ? Buffer.alloc(0) : Buffer.from(entry.body);
  put(header, 0, 100, entry.name);
  put(header, 100, 8, octal(entry.mode ?? ((entry.type ?? "0") === "5" ? 0o755 : 0o644), 7));
  put(header, 108, 8, octal(0, 7));
  put(header, 116, 8, octal(0, 7));
  put(header, 124, 12, octal(entry.size ?? body.length, 11));
  put(header, 136, 12, octal(0, 11));
  put(header, 156, 1, entry.type ?? "0");
  put(header, 157, 100, entry.linkName ?? "");
  put(header, 257, 8, entry.magic === "gnu" ? "ustar  \0" : "ustar\x0000");
  header.fill(" ", 148, 156);
  const sum = header.reduce((total, byte) => total + byte, 0);
  put(header, 148, 8, `${sum.toString(8).padStart(6, "0")}\0 `);
  return header;
}

/** A pax record "<length> <key>=<value>\n", whose length counts itself. */
export function paxRecord(key: string, value: string): string {
  const rest = ` ${key}=${value}\n`;
  let length = rest.length + 1;
  while (`${length}${rest}`.length !== length) length += 1;
  return `${length}${rest}`;
}

const padded = (body: Buffer): Buffer => Buffer.concat([body, Buffer.alloc((BLOCK - (body.length % BLOCK)) % BLOCK)]);

/** The uncompressed archive: each entry's header and body, then the two zero blocks that end it. */
export function tarArchive(entries: readonly TarEntry[], end = true): Buffer {
  const parts = entries.flatMap((entry) => [tarHeader(entry), padded(entry.body === undefined ? Buffer.alloc(0) : Buffer.from(entry.body))]);
  return Buffer.concat([...parts, ...(end ? [Buffer.alloc(BLOCK * 2)] : [])]);
}

/** The same archive gzipped, as a release package is. */
export const tarGz = (entries: readonly TarEntry[], end = true): Buffer => gzipSync(tarArchive(entries, end));

/** The three entries every release has, so a test package differs from a real one only in what the test adds. */
export const releaseEntries = (version = "9.9.9"): TarEntry[] => [
  { name: "./", type: "5" },
  { name: "./package.json", body: JSON.stringify({ name: "fardeskd", version }) },
  { name: "./install-local.sh", body: "#!/bin/sh\n" },
  { name: "./dist/", type: "5" },
  { name: "./dist/main.js", body: "" },
];

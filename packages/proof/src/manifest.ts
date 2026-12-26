// The day manifest: what one day of the log commits to.

import { canonicalBytes, type Json } from "./canonical.ts";
import { sha256, toHex } from "./hash.ts";
import { TYPE_NAMES, type RecordType } from "./records.ts";

export type TreeHead = { n: number; root: string };

export type Manifest = {
  schema: 1;
  /** Which log this is. A verifier refuses a chain that changes name. */
  log: string;
  /** "real" or "synthetic". Synthetic logs exist for tests and demos. */
  kind: string;
  /** Position in the chain, from 0, with no gaps. */
  seq: number;
  /** The day this manifest closes, as a date in America/Sao_Paulo. */
  day: string;
  created_at: string;
  /** Hash of the previous day's manifest, or null for the first. */
  prev: string | null;
  /** The commit of the code that produced the records. */
  code: string;
  trees: Record<RecordType, TreeHead>;
};

export function manifestHash(manifest: Manifest): string {
  return toHex(sha256(canonicalBytes(manifest as unknown as Json)));
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const HASH = /^[0-9a-f]{64}$/;

/** Shape check. Returns a list of problems, empty when the manifest is well formed. */
export function manifestProblems(m: Manifest): string[] {
  const out: string[] = [];
  if (m.schema !== 1) out.push("schema is not 1");
  if (typeof m.log !== "string" || !m.log) out.push("log name missing");
  if (!Number.isSafeInteger(m.seq) || m.seq < 0) out.push("seq is not a non-negative integer");
  if (!DAY.test(m.day)) out.push("day is not YYYY-MM-DD");
  if (m.seq === 0 ? m.prev !== null : typeof m.prev !== "string" || !HASH.test(m.prev)) {
    out.push(m.seq === 0 ? "first manifest must have prev = null" : "prev is not a SHA-256 hash");
  }
  for (const t of TYPE_NAMES) {
    const head = m.trees?.[t];
    if (!head || !Number.isSafeInteger(head.n) || head.n < 0 || !HASH.test(head.root)) out.push(`tree ${t} is missing or malformed`);
  }
  const extra = Object.keys(m.trees ?? {}).filter((t) => !TYPE_NAMES.includes(t as RecordType));
  if (extra.length) out.push(`unknown trees: ${extra.join(", ")}`);
  return out;
}

/** Check a chain of manifests, oldest first: same log, no gaps, days move
 *  forward, and each names the hash of the one before. */
export function chainProblems(chain: Manifest[]): string[] {
  const out: string[] = [];
  chain.forEach((m, i) => {
    for (const p of manifestProblems(m)) out.push(`seq ${m.seq}: ${p}`);
    if (i === 0) return;
    const before = chain[i - 1]!;
    if (m.log !== before.log || m.kind !== before.kind) out.push(`seq ${m.seq}: log name or kind changed`);
    if (m.seq !== before.seq + 1) out.push(`seq ${m.seq}: expected ${before.seq + 1}`);
    if (!(m.day > before.day)) out.push(`seq ${m.seq}: day ${m.day} does not follow ${before.day}`);
    if (m.prev !== manifestHash(before)) out.push(`seq ${m.seq}: prev does not match the hash of seq ${before.seq}`);
  });
  if (chain[0] && chain[0].seq !== 0) out.push(`chain starts at seq ${chain[0].seq}, not 0`);
  return out;
}

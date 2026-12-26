// The log on disk: one folder per day, one manifest per day, each naming the one before.
//
//   <log>/log.json                      index: the chain of days and its head
//   <log>/days/<day>/manifest.json      canonical bytes: `sha256sum manifest.json` is the manifest hash
//   <log>/days/<day>/leaves/<type>.bin  the tree's leaf hashes, 32 bytes each, in tree order
//   <log>/days/<day>/records/<type>.jsonl  the records, for the small types
//   <log>/days/<day>/tsr/<authority>.tsr   timestamp tokens
//   <log>/days/<day>/anchors.json       what each token says and whether it verified
//
// Sample records are large and mostly unchanged from day to day, so the log
// keeps their leaf hashes and the records stay in the records folder.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { canonicalString, type Json } from "../canonical.ts";
import { concat, toHex, utf8 } from "../hash.ts";
import { merkleRoot } from "../merkle.ts";
import { chainProblems, manifestHash, type Manifest, type TreeHead } from "../manifest.ts";
import { buildTree, TYPE_NAMES, type ProofRecord, type RecordType, type Tree } from "../records.ts";
import { readTimestampResponse } from "../tsr.ts";
import { checkInclusion, proveRecord, splitLeaves, type InclusionProof, type Step } from "../verify.ts";
import { AUTHORITIES, opensslAvailable, requestToken, verifyToken } from "./tsa.ts";

const KEEP_RECORDS: RecordType[] = ["snapshot", "forecast", "review"];

export type Anchor = { authority: string; url: string; file: string; imprint: string; gen_time: string | null; verified: boolean; detail: string };
export type LogIndex = { schema: 1; log: string; kind: string; days: { seq: number; day: string; hash: string; anchors: number }[] };

export function readRecords(file: string): ProofRecord[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l, i) => {
    const r = JSON.parse(l) as ProofRecord;
    if (typeof r !== "object" || r === null || typeof r.type !== "string") throw new Error(`${file}:${i + 1}: not a record`);
    return r;
  });
}

function readIndex(logDir: string): LogIndex | null {
  const file = join(logDir, "log.json");
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as LogIndex) : null;
}

export function readManifest(logDir: string, day: string): Manifest {
  return JSON.parse(readFileSync(join(logDir, "days", day, "manifest.json"), "utf8")) as Manifest;
}

export function readLeaves(logDir: string, day: string, type: RecordType): Uint8Array[] {
  return splitLeaves(new Uint8Array(readFileSync(join(logDir, "days", day, "leaves", `${type}.bin`))));
}

export type SealOptions = {
  recordsDir: string;
  logDir: string;
  day: string;
  kind: string;
  log?: string;
  createdAt?: string;
  code?: string;
  /** Names of authorities to ask. Empty: seal without a timestamp, and say so. */
  authorities?: string[];
};

export type SealResult = { manifest: Manifest; hash: string; anchors: Anchor[]; already: boolean };

/** Close a day: build the trees, chain the manifest to the previous one, timestamp it. */
export async function seal(opts: SealOptions): Promise<SealResult> {
  const index = readIndex(opts.logDir) ?? { schema: 1 as const, log: opts.log ?? "aguas-puras/observatorio", kind: opts.kind, days: [] };
  if (index.kind !== opts.kind) throw new Error(`this log holds ${index.kind} data; refusing to add ${opts.kind}`);
  const head = index.days.at(-1) ?? null;

  const trees = {} as Record<RecordType, Tree>;
  const heads = {} as Record<RecordType, TreeHead>;
  const records = {} as Record<RecordType, ProofRecord[]>;
  for (const t of TYPE_NAMES) {
    records[t] = readRecords(join(opts.recordsDir, `${t}.jsonl`));
    trees[t] = buildTree(t, records[t]);
    heads[t] = { n: trees[t].n, root: trees[t].root };
  }

  const dayDir = join(opts.logDir, "days", opts.day);
  if (head && opts.day <= head.day) {
    // The log is append-only. Sealing a closed day again is allowed only when
    // nothing changed, so a re-run is harmless and a rewrite is impossible.
    if (opts.day === head.day) {
      const prior = readManifest(opts.logDir, opts.day);
      if (TYPE_NAMES.every((t) => prior.trees[t].root === heads[t].root && prior.trees[t].n === heads[t].n)) {
        const anchors = JSON.parse(readFileSync(join(dayDir, "anchors.json"), "utf8")) as Anchor[];
        return { manifest: prior, hash: manifestHash(prior), anchors, already: true };
      }
    }
    throw new Error(`day ${opts.day} is not after the log's head (${head.day}); a closed day cannot be rewritten`);
  }

  const manifest: Manifest = {
    schema: 1,
    log: index.log,
    kind: opts.kind,
    seq: head ? head.seq + 1 : 0,
    day: opts.day,
    created_at: opts.createdAt ?? new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    prev: head ? head.hash : null,
    code: opts.code ?? "unknown",
    trees: heads
  };
  const hash = manifestHash(manifest);

  mkdirSync(join(dayDir, "leaves"), { recursive: true });
  mkdirSync(join(dayDir, "records"), { recursive: true });
  mkdirSync(join(dayDir, "tsr"), { recursive: true });
  writeFileSync(join(dayDir, "manifest.json"), utf8(canonicalString(manifest as unknown as Json)));
  for (const t of TYPE_NAMES) {
    writeFileSync(join(dayDir, "leaves", `${t}.bin`), concat(...trees[t].leaves));
    if (KEEP_RECORDS.includes(t)) {
      writeFileSync(join(dayDir, "records", `${t}.jsonl`), records[t].map((r) => canonicalString(r) + "\n").join(""));
    }
  }

  const anchors: Anchor[] = [];
  for (const name of opts.authorities ?? []) {
    const authority = AUTHORITIES[name];
    if (!authority) throw new Error(`unknown timestamp authority ${name}`);
    const anchor: Anchor = { authority: name, url: authority.url, file: `tsr/${name}.tsr`, imprint: hash, gen_time: null, verified: false, detail: "" };
    try {
      const tsr = await requestToken(hash, authority);
      writeFileSync(join(dayDir, anchor.file), tsr);
      const checked = verifyToken(tsr, hash, authority);
      anchor.verified = checked.ok;
      anchor.detail = checked.detail;
      anchor.gen_time = readTimestampResponse(tsr).genTime;
    } catch (err) {
      anchor.detail = err instanceof Error ? err.message : String(err);
    }
    anchors.push(anchor);
  }
  writeFileSync(join(dayDir, "anchors.json"), JSON.stringify(anchors, null, 1) + "\n");

  index.days.push({ seq: manifest.seq, day: manifest.day, hash, anchors: anchors.filter((a) => a.verified).length });
  writeFileSync(join(opts.logDir, "log.json"), JSON.stringify(index, null, 1) + "\n");
  return { manifest, hash, anchors, already: false };
}

/** Check a whole log. With `recordsDir`, the head day's trees are rebuilt from the records. */
/**
 * Check a whole log. A day without a timestamp token fails the check: an
 * unanchored day proves nothing about when it was written. `allowUnanchored`
 * turns that failure into a stated note, for a run that is offline on purpose
 * (a test, or CI on invented data) and must still check the chain and the trees.
 */
export function verifyLog(opts: { logDir: string; recordsDir?: string; tokens?: boolean; allowUnanchored?: boolean }): Step[] {
  const steps: Step[] = [];
  const index = readIndex(opts.logDir);
  if (!index || index.days.length === 0) return [{ name: "log", ok: false, detail: "no log found" }];
  const chain = index.days.map((d) => readManifest(opts.logDir, d.day));

  const problems = chainProblems(chain);
  steps.push({ name: "chain", ok: problems.length === 0, detail: problems.length ? problems.join("; ") : `${chain.length} day(s), each naming the hash of the day before` });

  const tokens = opts.tokens !== false;
  const haveOpenssl = tokens && opensslAvailable();
  chain.forEach((m, i) => {
    const entry = index.days[i]!;
    const hash = manifestHash(m);
    const dayDir = join(opts.logDir, "days", m.day);
    const onDisk = toHex(new Uint8Array(readFileSync(join(dayDir, "manifest.json"))));
    const canonical = toHex(utf8(canonicalString(m as unknown as Json)));
    steps.push({ name: `${m.day} manifest`, ok: hash === entry.hash && onDisk === canonical, detail: `sha256 ${hash}` });

    for (const t of TYPE_NAMES) {
      const leaves = readLeaves(opts.logDir, m.day, t);
      const root = toHex(merkleRoot(leaves));
      let ok = root === m.trees[t].root && leaves.length === m.trees[t].n;
      let detail = `${leaves.length} leaves`;
      const kept = join(dayDir, "records", `${t}.jsonl`);
      const source = existsSync(kept) ? kept : opts.recordsDir && i === chain.length - 1 ? join(opts.recordsDir, `${t}.jsonl`) : null;
      if (source) {
        const rebuilt = buildTree(t, readRecords(source));
        ok = ok && rebuilt.root === m.trees[t].root;
        detail += `, rebuilt from ${rebuilt.n} records`;
      } else {
        detail += ", leaf hashes only (records not supplied)";
      }
      steps.push({ name: `${m.day} ${t} tree`, ok, detail });
    }

    const anchors = JSON.parse(readFileSync(join(dayDir, "anchors.json"), "utf8")) as Anchor[];
    if (anchors.length === 0) {
      steps.push({
        name: `${m.day} timestamp`,
        ok: opts.allowUnanchored === true,
        detail: opts.allowUnanchored ? "no timestamp token: this day is NOT anchored (accepted for this run by --allow-unanchored)" : "no timestamp token: this day is not anchored"
      });
    }
    let good = 0;
    for (const a of anchors) {
      const authority = AUTHORITIES[a.authority];
      const file = join(dayDir, a.file);
      if (!authority || !existsSync(file)) {
        steps.push({ name: `${m.day} token ${a.authority}`, ok: false, detail: a.detail || "token file missing" });
        continue;
      }
      const tsr = new Uint8Array(readFileSync(file));
      let info;
      try {
        info = readTimestampResponse(tsr);
      } catch (err) {
        steps.push({ name: `${m.day} token ${a.authority}`, ok: false, detail: String(err) });
        continue;
      }
      if (info.imprint !== hash) {
        steps.push({ name: `${m.day} token ${a.authority}`, ok: false, detail: "token covers another hash" });
      } else if (!tokens) {
        steps.push({ name: `${m.day} token ${a.authority}`, ok: true, detail: `covers this manifest, dated ${info.genTime}; signature NOT checked (--no-tokens)` });
      } else if (!haveOpenssl) {
        steps.push({ name: `${m.day} token ${a.authority}`, ok: false, detail: "openssl not found: signature not checked" });
      } else {
        const checked = verifyToken(tsr, hash, authority);
        if (checked.ok) good++;
        steps.push({ name: `${m.day} token ${a.authority}`, ok: checked.ok, detail: checked.ok ? `signature verified; dated ${info.genTime}` : checked.detail });
      }
    }
    if (tokens && anchors.length > 0) {
      steps.push({ name: `${m.day} anchored`, ok: good > 0, detail: `${good} of ${anchors.length} token(s) verified` });
    }
  });
  return steps;
}

/** Find one record by matching fields and build its inclusion proof. */
export function prove(opts: { logDir: string; recordsDir: string; day: string; type: RecordType; match: Record<string, Json> }): InclusionProof {
  const kept = join(opts.logDir, "days", opts.day, "records", `${opts.type}.jsonl`);
  const records = readRecords(existsSync(kept) ? kept : join(opts.recordsDir, `${opts.type}.jsonl`));
  const hits = records.filter((r) => Object.entries(opts.match).every(([k, v]) => r[k] === v));
  if (hits.length !== 1) throw new Error(`${hits.length} records match; narrow the match to exactly one`);
  return proveRecord(hits[0]!, readLeaves(opts.logDir, opts.day, opts.type), readManifest(opts.logDir, opts.day));
}

export function checkProofFile(proof: InclusionProof, logDir: string): Step[] {
  return checkInclusion(proof, readManifest(logDir, proof.day));
}

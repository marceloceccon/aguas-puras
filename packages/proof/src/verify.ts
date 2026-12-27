// Checks that run the same on the command line and in the page.

import { equalBytes, fromHex, toHex } from "./hash.ts";
import { inclusionPath, rootFromPath } from "./merkle.ts";
import { manifestHash, type Manifest } from "./manifest.ts";
import { isRecordType, recordLeaf, type ProofRecord, type RecordType } from "./records.ts";
import { OID_SHA256, readTimestampResponse } from "./tsr.ts";

/** Everything a stranger needs to check that one record is in one day's log. */
export type InclusionProof = {
  schema: 1;
  record: ProofRecord;
  type: RecordType;
  day: string;
  index: number;
  n: number;
  path: string[];
  root: string;
  manifest: string;
};

export type Step = { name: string; ok: boolean; detail: string };

/** Split a leaves file (32-byte hashes, in tree order) into hashes. */
export function splitLeaves(bin: Uint8Array): Uint8Array[] {
  if (bin.length % 32 !== 0) throw new Error("leaves file is not a multiple of 32 bytes");
  const out: Uint8Array[] = [];
  for (let i = 0; i < bin.length; i += 32) out.push(bin.subarray(i, i + 32));
  return out;
}

/** Build an inclusion proof for a record from the day's leaves. */
export function proveRecord(record: ProofRecord, leaves: Uint8Array[], manifest: Manifest): InclusionProof {
  if (!isRecordType(record.type)) throw new Error(`unknown record type ${record.type}`);
  const leaf = recordLeaf(record);
  const index = leaves.findIndex((l) => equalBytes(l, leaf));
  if (index < 0) throw new Error("this record is not in the day's tree");
  return {
    schema: 1,
    record,
    type: record.type,
    day: manifest.day,
    index,
    n: leaves.length,
    path: inclusionPath(leaves, index).map(toHex),
    root: manifest.trees[record.type].root,
    manifest: manifestHash(manifest)
  };
}

/** Check a proof against a manifest. Every step is reported, passed or not. */
export function checkInclusion(proof: InclusionProof, manifest: Manifest): Step[] {
  const steps: Step[] = [];
  const mh = manifestHash(manifest);
  steps.push({ name: "manifest", ok: proof.manifest === mh, detail: `hash of the manifest for ${manifest.day}: ${mh}` });
  const head = isRecordType(proof.type) ? manifest.trees[proof.type] : undefined;
  steps.push({
    name: "tree",
    ok: !!head && head.root === proof.root && head.n === proof.n,
    detail: head ? `the manifest commits to ${head.n} ${proof.type} records under root ${head.root}` : `no ${proof.type} tree in the manifest`
  });
  let root: Uint8Array | null = null;
  let leafHex = "";
  try {
    if (proof.record.type !== proof.type) throw new Error("record type differs from the proof's tree");
    const leaf = recordLeaf(proof.record);
    leafHex = toHex(leaf);
    root = rootFromPath(leaf, proof.index, proof.n, proof.path.map(fromHex));
  } catch (err) {
    steps.push({ name: "leaf", ok: false, detail: String(err instanceof Error ? err.message : err) });
    return steps;
  }
  steps.push({ name: "leaf", ok: true, detail: `hash of the record: ${leafHex}` });
  steps.push({
    name: "path",
    ok: root !== null && toHex(root) === proof.root,
    detail: `${proof.path.length} sibling hashes from leaf ${proof.index} of ${proof.n} lead to ${root ? toHex(root) : "nothing"}`
  });
  return steps;
}

/** What a timestamp token says about a manifest. Reads the token; does not check its signature. */
export function checkTokenRefersTo(tsr: Uint8Array, manifest: Manifest): Step & { genTime: string | null } {
  try {
    const info = readTimestampResponse(tsr);
    const mh = manifestHash(manifest);
    const ok = info.status <= 1 && info.hashAlgorithm === OID_SHA256 && info.imprint === mh;
    return { name: "token", ok, genTime: info.genTime, detail: ok ? `the token covers this manifest and is dated ${info.genTime}` : `the token covers ${info.imprint}, not this manifest` };
  } catch (err) {
    return { name: "token", ok: false, genTime: null, detail: String(err instanceof Error ? err.message : err) };
  }
}

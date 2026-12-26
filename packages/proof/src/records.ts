// Record types and how a record becomes a leaf.

import { canonicalBytes, type Json } from "./canonical.ts";
import { compareBytes, concat, toHex } from "./hash.ts";
import { leafHash, merkleRoot } from "./merkle.ts";

/** One tree per type per day. The type byte is hashed with the record, so a
 *  leaf of one tree can never be presented as a leaf of another. */
export const RECORD_TYPES = {
  snapshot: 0x01, // a source file as downloaded: name, bytes, SHA-256
  sample: 0x02, //   one published sample row
  forecast: 0x03, // one sealed forecast for one point and one target day
  review: 0x04 //    one reviewer verdict on one finding
} as const;

export type RecordType = keyof typeof RECORD_TYPES;
export type ProofRecord = { [key: string]: Json } & { type: string };

export const TYPE_NAMES = Object.keys(RECORD_TYPES) as RecordType[];

export function isRecordType(value: string): value is RecordType {
  return Object.hasOwn(RECORD_TYPES, value);
}

/** The bytes that are hashed for a record: its type byte, then its canonical JSON. */
export function recordBytes(record: ProofRecord): Uint8Array {
  if (!isRecordType(record.type)) throw new Error(`unknown record type ${JSON.stringify(record.type)}`);
  return concat(new Uint8Array([RECORD_TYPES[record.type]]), canonicalBytes(record));
}

export function recordLeaf(record: ProofRecord): Uint8Array {
  return leafHash(recordBytes(record));
}

export type Tree = { type: RecordType; n: number; root: string; leaves: Uint8Array[] };

/** Build the tree of one type. Leaves are ordered by the bytes that were
 *  hashed, so the root depends on the set of records and not on file order. */
export function buildTree(type: RecordType, records: ProofRecord[]): Tree {
  const items = records.map((r) => {
    if (r.type !== type) throw new Error(`record of type ${r.type} in the ${type} tree`);
    return recordBytes(r);
  });
  items.sort(compareBytes);
  const leaves = items.map(leafHash);
  return { type, n: leaves.length, root: toHex(merkleRoot(leaves)), leaves };
}

// Merkle trees as defined for Certificate Transparency (RFC 6962 §2.1,
// RFC 9162 §2.1). Leaves and inner nodes are hashed with different prefixes,
// and an odd node is promoted, never duplicated, so two different lists of
// leaves cannot share a root.

import { concat, equalBytes, sha256 } from "./hash.ts";

const LEAF = new Uint8Array([0x00]);
const NODE = new Uint8Array([0x01]);

export function leafHash(data: Uint8Array): Uint8Array {
  return sha256(concat(LEAF, data));
}

function nodeHash(left: Uint8Array, right: Uint8Array): Uint8Array {
  return sha256(concat(NODE, left, right));
}

/** Largest power of two strictly smaller than n (n > 1). */
function split(n: number): number {
  let k = 1;
  while (k * 2 < n) k *= 2;
  return k;
}

/** Root of the tree over leaf hashes[lo, hi). The empty tree hashes the empty string. */
export function merkleRoot(leaves: Uint8Array[], lo = 0, hi = leaves.length): Uint8Array {
  const n = hi - lo;
  if (n === 0) return sha256(new Uint8Array(0));
  if (n === 1) return leaves[lo]!;
  const k = split(n);
  return nodeHash(merkleRoot(leaves, lo, lo + k), merkleRoot(leaves, lo + k, hi));
}

/** Audit path for leaf `index`: the sibling hashes from the leaf up to the root. */
export function inclusionPath(leaves: Uint8Array[], index: number, lo = 0, hi = leaves.length): Uint8Array[] {
  const n = hi - lo;
  if (index < 0 || index >= n) throw new Error("leaf index out of range");
  if (n === 1) return [];
  const k = split(n);
  if (index < k) return [...inclusionPath(leaves, index, lo, lo + k), merkleRoot(leaves, lo + k, hi)];
  return [...inclusionPath(leaves, index - k, lo + k, hi), merkleRoot(leaves, lo, lo + k)];
}

/** RFC 9162 §2.1.3.2: recompute the root from a leaf, its position and its audit path. */
export function rootFromPath(leaf: Uint8Array, index: number, treeSize: number, path: Uint8Array[]): Uint8Array | null {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(treeSize) || index < 0 || index >= treeSize) return null;
  let fn = index;
  let sn = treeSize - 1;
  let r = leaf;
  for (const p of path) {
    if (sn === 0) return null;
    if (fn % 2 === 1 || fn === sn) {
      r = nodeHash(p, r);
      if (fn % 2 === 0) {
        while (fn % 2 === 0 && fn !== 0) {
          fn = Math.floor(fn / 2);
          sn = Math.floor(sn / 2);
        }
      }
    } else {
      r = nodeHash(r, p);
    }
    fn = Math.floor(fn / 2);
    sn = Math.floor(sn / 2);
  }
  return sn === 0 ? r : null;
}

export function verifyInclusion(leaf: Uint8Array, index: number, treeSize: number, path: Uint8Array[], root: Uint8Array): boolean {
  const r = rootFromPath(leaf, index, treeSize, path);
  return r !== null && equalBytes(r, root);
}

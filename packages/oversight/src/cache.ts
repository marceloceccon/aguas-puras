// Verdicts are kept in an append-only file and reused.
//
// The key is the SHA-256 of (canonical finding, prompt hash, reviewer id,
// effort). Change any of the four and the finding is reviewed again; change
// none and the reviewer is not paid twice for the same question.

import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { canonical, sha256Hex } from "./hash.ts";
import { type Finding, type Verdict, validateVerdict } from "./schema.ts";

export function cacheKey(finding: Finding, promptHash: string, reviewerId: string, effort: string): string {
  return (
    "sha256:" +
    sha256Hex(canonical({ finding, prompt_hash: promptHash, reviewer: reviewerId, effort }))
  );
}

export class VerdictCache {
  readonly path: string;
  private byKey = new Map<string, Verdict>();

  constructor(path: string) {
    this.path = path;
    if (existsSync(path)) {
      for (const line of readFileSync(path, "utf8").split("\n")) {
        if (!line.trim()) continue;
        const verdict = validateVerdict(JSON.parse(line));
        this.byKey.set(verdict.cache_key, verdict);
      }
    }
  }

  get(key: string): Verdict | undefined {
    return this.byKey.get(key);
  }

  /** Append one verdict. The file is never rewritten. */
  put(verdict: Verdict): void {
    mkdirSync(dirname(this.path), { recursive: true });
    appendFileSync(this.path, JSON.stringify(verdict) + "\n");
    this.byKey.set(verdict.cache_key, verdict);
  }

  get size(): number {
    return this.byKey.size;
  }
}

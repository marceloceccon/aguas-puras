import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { VerdictCache } from "../src/cache.ts";
import { PROMPT_HASH } from "../src/hash.ts";
import { Ledger } from "../src/ledger.ts";
import type { Reviewer, ReviewOutcome } from "../src/reviewers/types.ts";
import { ZERO_USAGE } from "../src/reviewers/types.ts";
import type { Action, Finding, Verdict } from "../src/schema.ts";

export const tmp = (): string => mkdtempSync(join(tmpdir(), "oversight-"));

export const FIXED_NOW = () => new Date("2026-12-26T19:00:00Z");

export function makeVerdict(finding: Finding, verdict: Verdict["verdict"], action: Action, extra: Partial<Verdict> = {}): Verdict {
  return {
    schema: 1,
    finding_id: finding.id,
    verdict,
    action,
    reasons: [],
    reviewer: "test",
    model: "test",
    prompt_hash: PROMPT_HASH,
    cache_key: "sha256:" + "0".repeat(64),
    usage: { ...ZERO_USAGE },
    cost_usd_micro: 0,
    reviewed_at: "2026-12-26T19:00:00Z",
    ...extra,
  };
}

/** A reviewer that charges a fixed amount, counts its calls and answers "supported, publish". */
export class PaidReviewer implements Reviewer {
  readonly id = "paid-test";
  readonly effort = "high";
  calls = 0;
  costMicro: number;
  worstMicro: number;
  failWith: ReviewOutcome | null = null;

  constructor(costMicro = 100_000, worstMicro = 500_000) {
    this.costMicro = costMicro;
    this.worstMicro = worstMicro;
  }

  worstCaseMicro(): number {
    return this.worstMicro;
  }

  async review(finding: Finding, ctx: { cacheKey: string; now: () => Date }): Promise<ReviewOutcome> {
    this.calls++;
    if (this.failWith) return this.failWith;
    const usage = { ...ZERO_USAGE, input_tokens: 1000, output_tokens: 2000 };
    return {
      ok: true,
      verdict: makeVerdict(finding, "supported", "publish", {
        reviewer: this.id,
        model: this.id,
        cache_key: ctx.cacheKey,
        usage,
        cost_usd_micro: this.costMicro,
      }),
      call: { model: this.id, usage, cost_usd_micro: this.costMicro, stop_reason: "end_turn" },
    };
  }
}

export function workspace(caps: { run: number; month: number }, now: () => Date = FIXED_NOW, run = "run-1", dir = tmp()) {
  return {
    dir,
    cache: new VerdictCache(join(dir, "verdicts.jsonl")),
    ledger: new Ledger(join(dir, "ledger.jsonl"), { run, runCapMicro: caps.run, monthCapMicro: caps.month, now }),
  };
}

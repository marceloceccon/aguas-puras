// Run findings through a reviewer: cache first, then the ledger, then the call.

import { cacheKey, type VerdictCache } from "./cache.ts";
import { PROMPT_HASH } from "./hash.ts";
import type { Ledger } from "./ledger.ts";
import type { Finding, Verdict } from "./schema.ts";
import { type Reviewer, type UnavailableReason, ZERO_USAGE } from "./reviewers/types.ts";

export interface ReviewResult {
  finding: Finding;
  cacheKey: string;
  verdict: Verdict | null;
  cached: boolean;
  unavailable?: { reason: UnavailableReason; detail: string };
}

export interface RunOptions {
  reviewer: Reviewer;
  cache: VerdictCache;
  ledger: Ledger;
  concurrency?: number;
  purpose?: string;
  now?: () => Date;
  onResult?: (result: ReviewResult, done: number, total: number) => void;
}

export interface RunSummary {
  results: ReviewResult[];
  calls: number;
  cached: number;
  /** Why the run stopped early, if it did. */
  stopped: string | null;
}

export function keyFor(finding: Finding, reviewer: Reviewer): string {
  return cacheKey(finding, PROMPT_HASH, reviewer.id, reviewer.effort);
}

/**
 * Review every finding, in order of arrival. A finding ends with a verdict or
 * with a stated reason for having none; nothing is dropped and nothing is
 * assumed. The run stops early when a cap is reached or when a failure would
 * repeat on every call. A cap is reached when a call is refused with no other
 * call in flight: side-by-side calls each reserve their worst case, and a
 * refusal caused only by those reservations waits for them to settle.
 */
export async function reviewFindings(findings: Finding[], options: RunOptions): Promise<RunSummary> {
  const { reviewer, cache, ledger } = options;
  const now = options.now ?? (() => new Date());
  const results: ReviewResult[] = new Array(findings.length);
  let next = 0;
  let done = 0;
  let calls = 0;
  let cached = 0;
  let stopped: string | null = null;
  let consecutiveErrors = 0;
  let inFlight = 0;
  const waiting: (() => void)[] = [];

  const finish = (index: number, result: ReviewResult) => {
    results[index] = result;
    done++;
    options.onResult?.(result, done, findings.length);
  };

  const worker = async (): Promise<void> => {
    for (;;) {
      const index = next++;
      const finding = findings[index];
      if (finding === undefined) return;
      const key = keyFor(finding, reviewer);

      const hit = cache.get(key);
      if (hit) {
        cached++;
        finish(index, { finding, cacheKey: key, verdict: hit, cached: true });
        continue;
      }
      if (stopped) {
        finish(index, { finding, cacheKey: key, verdict: null, cached: false, unavailable: { reason: "stopped", detail: stopped } });
        continue;
      }

      // A refusal while other calls are in flight may only mean that their worst
      // cases are still reserved. Their real cost is a fraction of that, so wait
      // for one to settle and ask again. A refusal with nothing in flight is the
      // cap itself, and that ends the run.
      const worst = reviewer.worstCaseMicro(finding);
      let grant = ledger.reserve(worst);
      while (!grant.ok && inFlight > 0 && !stopped) {
        await new Promise<void>((resolve) => waiting.push(resolve));
        grant = ledger.reserve(worst);
      }
      if (stopped) {
        if (grant.ok) ledger.release(grant.reservation);
        finish(index, { finding, cacheKey: key, verdict: null, cached: false, unavailable: { reason: "stopped", detail: stopped } });
        continue;
      }
      if (!grant.ok) {
        stopped = `the ${grant.cap} cap leaves no room for another call`;
        finish(index, { finding, cacheKey: key, verdict: null, cached: false, unavailable: { reason: "cap", detail: stopped } });
        continue;
      }

      calls++;
      inFlight++;
      let outcome: Awaited<ReturnType<typeof reviewer.review>>;
      try {
        outcome = await reviewer.review(finding, { cacheKey: key, now });
      } catch (err) {
        // A reviewer reports failure as an outcome. If one throws anyway, free the
        // reservation and wake the others before the error leaves this worker.
        ledger.release(grant.reservation);
        inFlight--;
        waiting.splice(0).forEach((wake) => wake());
        throw err;
      }
      const call = outcome.call;
      ledger.settle(
        grant.reservation,
        {
          purpose: options.purpose ?? "review",
          finding_id: finding.id,
          cache_key: key,
          reviewer: reviewer.id,
          model: call?.model ?? reviewer.id,
          outcome: outcome.ok ? "verdict" : `unavailable:${outcome.reason}`,
          usage: call?.usage ?? { ...ZERO_USAGE },
          cost_usd_micro: call?.cost_usd_micro ?? 0,
        },
        call !== null,
      );
      inFlight--;
      waiting.splice(0).forEach((wake) => wake());

      if (outcome.ok) {
        consecutiveErrors = 0;
        cache.put(outcome.verdict);
        finish(index, { finding, cacheKey: key, verdict: outcome.verdict, cached: false });
        continue;
      }
      finish(index, { finding, cacheKey: key, verdict: null, cached: false, unavailable: { reason: outcome.reason, detail: outcome.detail } });
      if (outcome.fatal) {
        stopped = `stopped after a failure that would repeat: ${outcome.detail}`;
      } else if (outcome.reason === "api_error" || outcome.reason === "timeout") {
        if (++consecutiveErrors >= 5) stopped = `stopped after 5 failed calls in a row: ${outcome.detail}`;
      } else {
        consecutiveErrors = 0;
      }
    }
  };

  const width = Math.max(1, Math.min(options.concurrency ?? 1, findings.length));
  await Promise.all(Array.from({ length: width }, worker));
  return { results, calls, cached, stopped };
}

import type { Finding, Verdict, VerdictUsage } from "../schema.ts";

/** What one call cost, whether or not it produced a verdict. */
export interface CallRecord {
  model: string;
  usage: VerdictUsage;
  cost_usd_micro: number;
  stop_reason: string | null;
}

export type UnavailableReason =
  | "refusal"
  | "max_tokens"
  | "schema"
  | "stop"
  | "api_error"
  | "timeout"
  | "cap"
  | "stopped";

export type ReviewOutcome =
  | { ok: true; verdict: Verdict; call: CallRecord }
  | {
      ok: false;
      reason: UnavailableReason;
      detail: string;
      /** Present when the API reported usage for the failed call. */
      call: CallRecord | null;
      /** The same failure would repeat on every finding: stop the run. */
      fatal: boolean;
    };

export interface ReviewContext {
  cacheKey: string;
  now: () => Date;
}

export interface Reviewer {
  /** What was asked: a model id, or "stub". Part of the cache key and of every verdict. */
  readonly id: string;
  /** Part of the cache key. "none" for the stub. */
  readonly effort: string;
  /** The most one review of this finding can cost, in micro-dollars. */
  worstCaseMicro(finding: Finding): number;
  review(finding: Finding, ctx: ReviewContext): Promise<ReviewOutcome>;
}

export const ZERO_USAGE: VerdictUsage = {
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
};

export function isoSeconds(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, "Z");
}

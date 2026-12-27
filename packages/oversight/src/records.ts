// Review records for the proof log.
//
// One record per finding per day says what was decided about it: the state it
// ended in, the reviewer's verdict and action, and the reason codes after the
// rules in src/state.ts. Strings, integers and null only, so the day's
// manifest can commit to it and a later change of mind is a new record on a
// later day, never an edit.
//
// The reviewer's free-text notes are left out: the log is public, and the
// notes are not shown until a person has read them.

import type { Finding, Verdict } from "./schema.ts";
import { decide } from "./state.ts";

export interface ReviewRecord {
  type: "review";
  /** The finding's id, which is itself a hash of the claim and its parameters. */
  finding: string;
  finding_type: string;
  data_through: string;
  state: string;
  verdict: string | null;
  /** The reviewer's own action, before any rule made it stricter. */
  action: string | null;
  /** Reason codes of the final decision, sorted, without repeats. */
  reasons: string[];
  reviewer: string | null;
  model: string | null;
  prompt: string | null;
  reviewed_at: string | null;
}

export function reviewRecords(items: { finding: Finding; verdict: Verdict | null }[]): ReviewRecord[] {
  return items
    .map(({ finding, verdict }) => {
      const decision = decide(finding, verdict);
      // A verdict that was not accepted as a review (no verdict, or a stub
      // verdict on real data) leaves no reviewer fields behind.
      const used = decision.effective ? verdict : null;
      return {
        type: "review" as const,
        finding: finding.id,
        finding_type: finding.type,
        data_through: finding.data_through,
        state: decision.state,
        verdict: used?.verdict ?? null,
        action: used?.action ?? null,
        reasons: [...new Set((decision.effective?.reasons ?? []).map((r) => r.code))].sort(),
        reviewer: used?.reviewer ?? null,
        model: used?.model ?? null,
        prompt: used?.prompt_hash ?? null,
        reviewed_at: used?.reviewed_at ?? null,
      };
    })
    .sort((a, b) => (a.finding < b.finding ? -1 : a.finding > b.finding ? 1 : 0));
}

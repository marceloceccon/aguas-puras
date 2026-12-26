// What becomes of a finding after review.
//
//   computed ─► awaiting_review ─► published
//                              ├─► downgraded          shown as a lead, with the reason
//                              ├─► blocked             counted, text not shown
//                              ├─► needs_human         counted, text not shown
//                              └─► review_unavailable  counted, text not shown
//
// The reviewer's answer is an input to this function, not the result. Code
// applies four rules on top of it, and every rule can only make the outcome
// stricter:
//
//   1. No verdict, or a verdict for another finding: review_unavailable.
//      A verdict from the stub is no verdict for a finding about real data:
//      the stub exercises the plumbing on synthetic data and reviews nothing.
//   2. "publish" needs the verdict "supported". A sentence the reviewer calls
//      refuted is blocked whatever action came with it.
//   3. An attack analysis that failed forbids "publish": the finding is
//      downgraded with the reason attack_fails.
//   4. A finding marked requires_human is never shown on the reviewer's word
//      alone: it ends as needs_human at best.
//
// The reviewer cannot upgrade or rewrite. Its answer has no field that could
// carry claim text, and the sentence shown is always the one code rendered.

import type { Action, Finding, Published, Reason, ReasonCode, State, Verdict } from "./schema.ts";
import { REASON_LABELS_PT } from "./schema.ts";

/** The id every stub verdict carries as its reviewer. */
export const STUB_ID = "stub";

export type Stage = "computed" | "awaiting_review" | State;

const NEXT: Record<Stage, Stage[]> = {
  computed: ["awaiting_review"],
  awaiting_review: ["published", "downgraded", "blocked", "needs_human", "review_unavailable"],
  published: [],
  downgraded: [],
  blocked: [],
  needs_human: [],
  // A later run may review what could not be reviewed before.
  review_unavailable: ["awaiting_review"],
};

export function canMove(from: Stage, to: Stage): boolean {
  return NEXT[from].includes(to);
}

/** How strict an action is. A rule may raise this number, never lower it. */
const STRICTNESS: Record<Action, number> = { publish: 0, downgrade: 1, needs_human: 2, block: 3 };
const STATE_OF: Record<Action, State> = {
  publish: "published",
  downgrade: "downgraded",
  needs_human: "needs_human",
  block: "blocked",
};

export const isStricterOrEqual = (a: Action, than: Action): boolean => STRICTNESS[a] >= STRICTNESS[than];

export interface Decision {
  state: State;
  /** The reviewer's verdict with the rules applied. Null when there was no usable verdict. */
  effective: Verdict | null;
  /** The rules that changed the reviewer's action, in order. */
  enforced: { rule: string; from: Action; to: Action }[];
}

const AUTO = "Regra automática: ";

export function decide(finding: Finding, verdict: Verdict | null | undefined): Decision {
  if (!verdict || verdict.finding_id !== finding.id) {
    return { state: "review_unavailable", effective: null, enforced: [] };
  }
  if (verdict.reviewer === STUB_ID && !finding.synthetic) {
    return { state: "review_unavailable", effective: null, enforced: [] };
  }

  let action: Action = verdict.action;
  const reasons: Reason[] = [...verdict.reasons];
  const enforced: Decision["enforced"] = [];
  const raise = (to: Action, rule: string, code: ReasonCode, note: string) => {
    if (STRICTNESS[to] <= STRICTNESS[action]) return;
    enforced.push({ rule, from: action, to });
    reasons.push({ code, note: AUTO + note });
    action = to;
  };

  if (verdict.verdict === "refuted") {
    raise("block", "refuted_is_blocked", "other", "o revisor considerou a frase refutada pela evidência.");
  }
  if (action === "publish" && verdict.verdict !== "supported") {
    raise("downgrade", "publish_needs_supported", "other", "só se publica uma frase que o revisor considerou sustentada.");
  }
  const failed = finding.attacks.filter((a) => a.holds === false).map((a) => a.name);
  if (action === "publish" && failed.length > 0) {
    raise("downgrade", "failed_attack", "attack_fails", `a frase não resistiu à análise ${failed.join(", ")}.`);
  }
  if (finding.requires_human) {
    raise("needs_human", "requires_human", "other", "este tipo de frase só é mostrado depois de lido por uma pessoa.");
  }

  return { state: STATE_OF[action], effective: { ...verdict, action, reasons }, enforced };
}

export interface ReviewedFinding {
  finding: Finding;
  /** Null when the review produced no verdict. */
  verdict: Verdict | null;
}

export interface PublishOptions {
  reviewer: string;
  generatedAt: string;
  /**
   * Cache keys of verdicts whose notes a person has read. The reviewer's notes
   * are free text written by a model, so they leave the building only then.
   * Notes written by the rules above are fixed text and are always kept.
   */
  notesRead?: Set<string>;
}

/** Build the file the site may read. Text that may not be shown is not in it. */
export function buildPublished(items: ReviewedFinding[], options: PublishOptions): Published {
  const counts = { published: 0, downgraded: 0, blocked: 0, needs_human: 0, review_unavailable: 0 };
  const findings: Published["findings"] = [];
  const withheld: Published["withheld"] = [];
  let notesWithheld = 0;

  for (const item of items) {
    const decision = decide(item.finding, item.verdict);
    counts[decision.state]++;
    const effective = decision.effective;
    if ((decision.state === "published" || decision.state === "downgraded") && effective) {
      const read = options.notesRead?.has(effective.cache_key) ?? false;
      const reasons = effective.reasons.map((r) => {
        if (read || r.note === "" || r.note.startsWith(AUTO)) return r;
        notesWithheld++;
        return { code: r.code, note: "" };
      });
      findings.push({ finding: item.finding, state: decision.state, verdict: { ...effective, reasons } });
    } else {
      withheld.push({
        finding_id: item.finding.id,
        type: item.finding.type,
        state: decision.state as "blocked" | "needs_human" | "review_unavailable",
        reason_codes: [...new Set((effective?.reasons ?? []).map((r) => r.code))],
      });
    }
  }

  return {
    schema: 1,
    generated_at: options.generatedAt,
    reviewer: options.reviewer,
    counts,
    findings,
    withheld,
    reason_labels_pt: { ...REASON_LABELS_PT },
    notes_withheld: notesWithheld,
  };
}

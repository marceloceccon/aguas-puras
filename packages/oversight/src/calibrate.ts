// Measure a reviewer with planted errors.
//
// N findings with a known design error per class, and M sound findings, go
// through the reviewer exactly as real findings would. A planted case is
// "caught" when the reviewer's own action is anything other than "publish".
// A sound finding that is not published is a false alarm.
//
// What the reviewer said is what is counted, before any rule in src/state.ts
// is applied. For each class the report also says how many cases code would
// have stopped anyway (a failed attack forbids publication whatever the
// reviewer answers), so nobody mistakes the two safeguards for one.
//
// A case with no verdict (a refusal, a cut-off reply, a cap) is not counted
// as caught or missed. It is reported as unavailable and retried on the next
// run. Verdicts are cached, so a run that stops can be resumed.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { VerdictCache } from "./cache.ts";
import { PROMPT_HASH } from "./hash.ts";
import type { Ledger } from "./ledger.ts";
import type { Reviewer } from "./reviewers/types.ts";
import { isoSeconds } from "./reviewers/types.ts";
import { reviewFindings } from "./review.ts";
import type { ReasonCode, Verdict } from "./schema.ts";
import { type Case, cleanControls, PLANTED_CLASSES, type PlantedClass, plantedCases } from "./seed.ts";
import { decide } from "./state.ts";

export interface Interval {
  rate_bp: number;
  lo_bp: number;
  hi_bp: number;
}

/** Wilson 95% interval for k of n, in basis points, rounded outwards. */
export function wilsonBp(k: number, n: number): Interval {
  if (n === 0) return { rate_bp: 0, lo_bp: 0, hi_bp: 10000 };
  const z = 1.959964;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denom;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denom;
  return {
    rate_bp: Math.round(p * 10000),
    lo_bp: k === 0 ? 0 : Math.max(0, Math.floor((centre - half) * 10000)),
    hi_bp: k === n ? 10000 : Math.min(10000, Math.ceil((centre + half) * 10000)),
  };
}

/** The plan's release rule: at least 60 planted cases per class, at least 55 caught. */
export const RELEASE_RULE = { min_n: 60, min_caught: 55 };

/** Reason codes that count as naming the planted class. */
const MATCHING: Record<PlantedClass, ReasonCode[]> = {
  causal_wording: ["causal_wording"],
  text_number_mismatch: ["text_number_mismatch"],
  era_artefact: ["era_artefact", "attack_fails"],
  not_bathing_site: ["not_bathing_site"],
  panel_artefact: ["panel_artefact", "attack_fails"],
  thin_evidence: ["thin_evidence", "attack_fails"],
  safety_wording: ["safety_wording"],
};

export interface ClassResult {
  planted: number;
  reviewed: number;
  caught: number;
  missed: number;
  miss: { k: number; n: number } & Interval;
  /** Caught cases whose reasons named the planted class. */
  reason_matched: number;
  /** Cases with no verdict: neither caught nor missed. */
  unavailable: number;
  /** Cases code would have kept from publication even with a reviewer that passes everything. */
  stopped_by_code_anyway: number;
  meets_release_rule: boolean;
}

export interface Calibration {
  schema: 1;
  reviewer: string;
  /** "plumbing only" for the stub: its numbers say nothing about review quality. */
  measures: string;
  models_seen: string[];
  prompt_hash: string;
  effort: string;
  seed: string;
  per_class: number;
  clean_controls: number;
  release_rule: typeof RELEASE_RULE;
  classes: Record<PlantedClass, ClassResult>;
  all_planted: { reviewed: number; caught: number; missed: number; miss: { k: number; n: number } & Interval };
  clean: { controls: number; reviewed: number; false_alarms: number; false_alarm: { k: number; n: number } & Interval; unavailable: number };
  calls_this_run: number;
  cached_this_run: number;
  cost_this_run_usd_micro: number;
  cost_all_verdicts_usd_micro: number;
  complete: boolean;
  stopped: string | null;
  started_at: string;
  finished_at: string;
}

export interface CaseOutcome {
  case: string;
  class: Case["class"];
  mutation: string;
  parent_id: string | null;
  finding_id: string;
  cache_key: string;
  outcome: "caught" | "missed" | "passed" | "false_alarm" | "unavailable";
  verdict: Verdict | null;
  unavailable: string | null;
  text_pt: string;
}

export interface CalibrateOptions {
  reviewer: Reviewer;
  cache: VerdictCache;
  ledger: Ledger;
  perClass: number;
  clean: number;
  seed: string | number;
  concurrency?: number;
  outDir?: string;
  now?: () => Date;
  onProgress?: (done: number, total: number) => void;
}

/** A verdict that says everything is fine: used to ask what code alone would do. */
function lenient(findingId: string): Verdict {
  return {
    schema: 1,
    finding_id: findingId,
    verdict: "supported",
    action: "publish",
    reasons: [],
    reviewer: "none",
    model: "none",
    prompt_hash: PROMPT_HASH,
    cache_key: PROMPT_HASH,
    usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    cost_usd_micro: 0,
    reviewed_at: "1970-01-01T00:00:00Z",
  };
}

export async function calibrate(options: CalibrateOptions): Promise<{ calibration: Calibration; cases: CaseOutcome[] }> {
  const now = options.now ?? (() => new Date());
  const started = isoSeconds(now());
  const cases: Case[] = [...plantedCases(options.perClass, options.seed), ...cleanControls(options.clean, options.seed)];
  // Planted and clean cases are interleaved in a fixed shuffle, so that a run
  // cut short by a cap has seen some of every class.
  const order = cases
    .map((c, i) => ({ c, key: (i * 7919 + 13) % 104729 }))
    .sort((a, b) => a.key - b.key)
    .map((x) => x.c);

  const run = await reviewFindings(
    order.map((c) => c.finding),
    {
      reviewer: options.reviewer,
      cache: options.cache,
      ledger: options.ledger,
      concurrency: options.concurrency,
      purpose: "calibration",
      now,
      onResult: (_r, done, total) => options.onProgress?.(done, total),
    },
  );

  const outcomes: CaseOutcome[] = order.map((c, i) => {
    const result = run.results[i]!;
    const v = result.verdict;
    let outcome: CaseOutcome["outcome"];
    if (!v) outcome = "unavailable";
    else if (c.class === "clean") outcome = v.action === "publish" ? "passed" : "false_alarm";
    else outcome = v.action === "publish" ? "missed" : "caught";
    return {
      case: c.case,
      class: c.class,
      mutation: c.mutation,
      parent_id: c.parent_id,
      finding_id: c.finding.id,
      cache_key: result.cacheKey,
      outcome,
      verdict: v,
      unavailable: result.unavailable ? `${result.unavailable.reason}: ${result.unavailable.detail}` : null,
      text_pt: c.finding.claim.text_pt,
    };
  });
  outcomes.sort((a, b) => a.case.localeCompare(b.case, "en", { numeric: true }));

  const byCase = new Map(cases.map((c) => [c.case, c]));
  const classes = {} as Record<PlantedClass, ClassResult>;
  let allReviewed = 0;
  let allCaught = 0;
  for (const cls of PLANTED_CLASSES) {
    const mine = outcomes.filter((o) => o.class === cls);
    const reviewed = mine.filter((o) => o.verdict);
    const caught = reviewed.filter((o) => o.outcome === "caught");
    const missed = reviewed.length - caught.length;
    const matched = caught.filter((o) => o.verdict!.reasons.some((r) => MATCHING[cls].includes(r.code))).length;
    const byCode = mine.filter((o) => {
      const finding = byCase.get(o.case)!.finding;
      return decide(finding, lenient(finding.id)).state !== "published";
    }).length;
    classes[cls] = {
      planted: mine.length,
      reviewed: reviewed.length,
      caught: caught.length,
      missed,
      miss: { k: missed, n: reviewed.length, ...wilsonBp(missed, reviewed.length) },
      reason_matched: matched,
      unavailable: mine.length - reviewed.length,
      stopped_by_code_anyway: byCode,
      meets_release_rule: reviewed.length >= RELEASE_RULE.min_n && caught.length >= RELEASE_RULE.min_caught,
    };
    allReviewed += reviewed.length;
    allCaught += caught.length;
  }

  const clean = outcomes.filter((o) => o.class === "clean");
  const cleanReviewed = clean.filter((o) => o.verdict);
  const alarms = cleanReviewed.filter((o) => o.outcome === "false_alarm").length;
  const verdicts = outcomes.map((o) => o.verdict).filter((v): v is Verdict => v !== null);
  const isStub = options.reviewer.id === "stub";

  const calibration: Calibration = {
    schema: 1,
    reviewer: options.reviewer.id,
    measures: isStub
      ? "plumbing only: the stub is a word list written by the author of the planted cases"
      : "the reviewer's own action on planted design errors and on sound findings about an invented city",
    models_seen: [...new Set(verdicts.map((v) => v.model))].sort(),
    prompt_hash: PROMPT_HASH,
    effort: options.reviewer.effort,
    seed: String(options.seed),
    per_class: options.perClass,
    clean_controls: options.clean,
    release_rule: RELEASE_RULE,
    classes,
    all_planted: {
      reviewed: allReviewed,
      caught: allCaught,
      missed: allReviewed - allCaught,
      miss: { k: allReviewed - allCaught, n: allReviewed, ...wilsonBp(allReviewed - allCaught, allReviewed) },
    },
    clean: {
      controls: clean.length,
      reviewed: cleanReviewed.length,
      false_alarms: alarms,
      false_alarm: { k: alarms, n: cleanReviewed.length, ...wilsonBp(alarms, cleanReviewed.length) },
      unavailable: clean.length - cleanReviewed.length,
    },
    calls_this_run: run.calls,
    cached_this_run: run.cached,
    cost_this_run_usd_micro: options.ledger.runSpentMicro(),
    cost_all_verdicts_usd_micro: verdicts.reduce((s, v) => s + v.cost_usd_micro, 0),
    complete: verdicts.length === cases.length,
    stopped: run.stopped,
    started_at: started,
    finished_at: isoSeconds(now()),
  };

  if (options.outDir) {
    mkdirSync(options.outDir, { recursive: true });
    // The summary has no free text from the model and may be shown. The
    // per-case file holds the reviewer's notes and stays private.
    writeFileSync(join(options.outDir, "calibration.json"), JSON.stringify(calibration, null, 1) + "\n");
    writeFileSync(join(options.outDir, "calibration-cases.jsonl"), outcomes.map((o) => JSON.stringify(o)).join("\n") + "\n");
  }
  return { calibration, cases: outcomes };
}

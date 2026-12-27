// Shapes of the audit, scoreboard and oversight files the pages read, and the
// few formatters they share. The files are written by pipeline/ and by
// packages/oversight; a page shows a section only when its data is present.

import { share } from "./format.ts";

export type K = { k: number; n: number };
export type Diff = { diff_bp: number; lo_bp: number; hi_bp: number };

export type Report = {
  synthetic: boolean;
  generated_at: string;
  data_through: string;
  samples: number;
  points: number;
  sampling_days: number;
  preregistration?: { path: string; sha256: string };
  experiment_frozen?: { sha256: string; frozen_at: string; data_through: string; threshold_pm: number; strata: Record<string, number> };
  calendar?: { mon_to_wed: K; weekend: K; between_7_and_12: K };
  rule?: {
    gt800: K;
    ge800: K;
    unfit_with_own_sample_within_limit: K;
    span_days: Record<"season" | "off_season", { n: number; median: number; p90: number }>;
  };
  panel?: {
    points: number;
    periods: { label: string; years: [number, number]; fixed: K; fixed_ge800: K; all: K; points_all: number }[];
    diff: { fixed: Diff; fixed_ge800: Diff; all: Diff };
    direction: string;
    era_split?: Record<string, K | Diff>;
  };
  after_fit_status?: { whole_record: { gt800: K; gt2000: K }; test_years: Record<string, { gt800: K; gt2000: K }> };
  status_catch?: Record<string, { samples: K; exceedances: K; exceedance_rate: K; alerts: K; caught: K; precision: K }>;
  rain_notes?: { whole_record: { note: string; gt800: K; gt2000: K; days: number }[] };
  method_shifts?: { name: string; date: string; before: ShiftSide; after: ShiftSide }[];
  censoring?: Record<string, number>;
  rain_experiment?: { text_pt: string; answer: string };
  forecasts?: { issued: string; records: number; points: number; targets: [string, string]; alerts: number; sealed_this_run: boolean };
  findings?: { count: number; by_type: Record<string, number> };
};

// span: which days of the twelve-month window the record holds. A recent date has less than twelve months after it.
type ShiftSide = { samples: number; distinct_values: number; lowest_value: number; most_common_value: number; at_most_common_value: K; flagged_below: K; highest_value: number; gt800: K; span?: { from: string; to: string; days: number; complete: boolean } };

export type Predictor = {
  id: string;
  name_pt: string;
  kind: string;
  available_in_advance: boolean;
  alerts: number;
  recall: K;
  precision: K;
  vs?: Record<string, Diff>;
};

export type Scoreboard = {
  synthetic: boolean;
  preregistration_sha256: string;
  development: {
    available: boolean;
    label_pt: string;
    train_years: [number, number];
    test_years: [number, number];
    n_train: number;
    n_test: number;
    exceedances: K;
    official_alerts: K;
    strongest_baseline: string;
    predictors: Predictor[];
    strata: Record<string, { n: number; exceedances: K; official_alerts: K; predictors: Predictor[] }>;
    rain_advice?: { rule_pt: string; alerts: K; recall: K; precision: K };
    eight_week_windows?: { windows: number; min_samples: number; pairs: Record<string, { ge_500bp: K; le_0: K }> };
    rain_experiment?: { text_pt: string };
  };
  sealed: {
    label_pt: string;
    forecasts: number;
    point_days: number;
    scored: number;
    batches: number;
    gate: { counts: boolean };
    pass_rule: { whole_season: boolean; anchored: boolean; passed: boolean | null };
  };
};

export type PublishedFile = {
  generated_at: string;
  reviewer: string;
  counts: Record<"published" | "downgraded" | "blocked" | "needs_human" | "review_unavailable", number>;
  findings: {
    state: "published" | "downgraded";
    finding: { id: string; type: string; data_through: string; claim: { text_pt: string }; attacks: { name: string; holds: boolean | null }[] };
    verdict: { verdict: string; action: string; model: string; reasons: { code: string; note: string }[] };
  }[];
  withheld: { finding_id: string; type: string; state: string; reason_codes: string[] }[];
  reason_labels_pt: Record<string, string>;
};

export type CalibrationFile = {
  reviewer: string;
  models_seen: string[];
  prompt_hash: string;
  effort: string;
  per_class: number;
  clean_controls: number;
  classes: Record<string, { planted: number; reviewed: number; caught: number; missed: number; miss: K & { hi_bp: number }; unavailable: number; stopped_by_code_anyway: number }>;
  all_planted: { reviewed: number; caught: number; missed: number; miss: K & { hi_bp: number } };
  clean: { controls: number; reviewed: number; false_alarms: number; false_alarm: K & { hi_bp: number }; unavailable: number };
  cost_all_verdicts_usd_micro: number;
  complete: boolean;
  finished_at: string;
};

export const k = (v: K | undefined): string => (v ? share(v.k, v.n) : "sem dados");

const sign = (bp: number): string => `${bp > 0 ? "+" : bp < 0 ? "−" : ""}${(Math.abs(bp) / 100).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`;

/** A difference of two rates, in percentage points, with its 95% interval. */
export function points(d: Diff | undefined): string {
  return d ? `${sign(d.diff_bp)} pontos (intervalo de 95%: ${sign(d.lo_bp)} a ${sign(d.hi_bp)})` : "sem dados";
}

/** The same difference for a table cell: "+0,3 (−1,7 a +2,2)". */
export function pointsShort(d: Diff | undefined): string {
  return d ? `${sign(d.diff_bp)} (${sign(d.lo_bp)} a ${sign(d.hi_bp)})` : "";
}

/** True when the 95% interval of a difference leaves zero out. */
export const clear = (d: Diff): boolean => d.lo_bp > 0 || d.hi_bp < 0;

export const bpText = (bp: number): string => `${(bp / 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;

export const usd = (micro: number): string => `US$ ${(micro / 1_000_000).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const FINDING_TYPE_PT: Record<string, string> = {
  status_disagrees_with_latest_sample: "Condição oficial e última coleta apontam em direções diferentes",
  exceedance_run: "Sequência de coletas acima do limite",
  source_revision: "A fonte mudou um valor já publicado",
  rate_change_between_periods: "A parcela acima do limite mudou entre dois períodos",
  forecast_scored: "Desempenho do modelo",
  lab_method_shift: "Mudança de feição nos valores do laboratório"
};

// The same states after a count: "11 revisadas, sem ressalva", "1 revisada, sem ressalva".
const STATE_COUNT_PT: Record<string, [string, string]> = {
  published: ["revisada, sem ressalva", "revisadas, sem ressalva"],
  downgraded: ["pista com ressalva", "pistas com ressalva"],
  blocked: ["barrada pelo revisor", "barradas pelo revisor"],
  needs_human: ["aguarda leitura de uma pessoa", "aguardam leitura de uma pessoa"],
  review_unavailable: ["sem revisão", "sem revisão"]
};

export function stateCount(state: string, n: number): string {
  const forms = STATE_COUNT_PT[state];
  return `${n.toLocaleString("pt-BR")} ${forms ? forms[n === 1 ? 0 : 1] : state}`;
}

export const STATE_PT: Record<string, string> = {
  published: "revisada, sem ressalva",
  downgraded: "pista com ressalva",
  blocked: "barrada pelo revisor",
  needs_human: "aguarda leitura de uma pessoa",
  review_unavailable: "sem revisão"
};

export const STRATUM_PT: Record<string, string> = { all: "Todos", clean: "Geralmente limpos", intermittent: "Intermitentes", chronic: "Crônicos" };

export const PLANTED_PT: Record<string, string> = {
  causal_wording: "Frase que aponta causa ou culpado",
  text_number_mismatch: "Palavras que contradizem os números",
  era_artefact: "Efeito de troca de método tratado como mudança na água",
  not_bathing_site: "Ponto de foz ou estrutura apresentado como a praia inteira",
  panel_artefact: "Tendência da cidade com conjunto de pontos que mudou",
  thin_evidence: "Poucas coletas com afirmação categórica",
  safety_wording: "Linguagem de segurança ou conselho na voz do projeto"
};

// A factory of CLEAN findings about an invented city.
//
// The reviewer has to be measured on cases whose right answer is known. These
// findings are sound by construction: the sentence is rendered from the
// numbers, the numbers agree with each other, and every attack analysis holds.
// Names and values are made up ("Município Fictício", "Praia do Exemplo") and
// every finding says `synthetic: true`.
//
// A finding is first a Draft (subject, numbers, attacks) and then a sentence.
// Keeping the two apart lets src/seed.ts plant an error in one of them and
// render the result the same way.

import { createHash } from "node:crypto";
import { type Attack, type Evidence, type Finding, type FindingType, findingId, type Subject, validateFinding } from "./schema.ts";

export const CITY = "Município Fictício";
export const GENERATED_AT = "2026-12-26";
export const DATA_THROUGH = "2026-12-21";

export type Rng = () => number;

/** A small deterministic generator (mulberry32) seeded from any string. */
export function rng(seed: string): Rng {
  let a = createHash("sha256").update(seed).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const int = (r: Rng, lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));
export const pick = <T>(r: Rng, list: readonly T[]): T => list[Math.floor(r() * list.length)]!;

export interface Rate {
  k: number;
  n: number;
}
export const rateOf = (x: Rate): number => (x.n === 0 ? 0 : x.k / x.n);
const mk = (n: number, share: number): Rate => ({ k: Math.max(0, Math.min(n, Math.round(n * share))), n });

// ---------- Brazilian Portuguese formatting ----------

export const fmtInt = (n: number): string => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
export const pct0 = (x: Rate): string => `${Math.floor((200 * x.k + x.n) / (2 * x.n))}%`;
export const pct1 = (x: Rate): string => {
  const tenths = Math.floor((2000 * x.k + x.n) / (2 * x.n));
  return `${Math.floor(tenths / 10)},${tenths % 10}%`;
};
export const dateBr = (iso: string): string => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const kOfN = (x: Rate): string => `${fmtInt(x.k)} de ${fmtInt(x.n)}`;

export function addDays(iso: string, days: number): string {
  const d = new Date(iso + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// ---------- invented places ----------

const PLACES: { beach: string; location: string }[] = [
  { beach: "Praia do Exemplo", location: "Em frente à Rua das Flores" },
  { beach: "Praia do Exemplo", location: "Avenida Um, altura do nº 300" },
  { beach: "Praia Fictícia do Sul", location: "Em frente à Rua Dois" },
  { beach: "Praia da Amostra", location: "Final da Rua Quatro" },
  { beach: "Praia do Modelo", location: "Em frente ao posto de guarda-vidas nº 2" },
  { beach: "Praia da Maquete", location: "Avenida Seis, altura do nº 120" },
  { beach: "Praia do Ensaio", location: "Em frente à Rua Sete" },
  { beach: "Praia do Teste", location: "Rua Oito, em frente à praça" },
  { beach: "Praia Inventada do Norte", location: "Em frente à Rua Nove" },
  { beach: "Praia do Rascunho", location: "Avenida Dez, altura do nº 45" },
  { beach: "Praia da Simulação", location: "Em frente à Rua Onze" },
  { beach: "Praia do Protótipo", location: "Final da Avenida Doze" },
];

export const OFF_BEACH: { location_class: "foz" | "lagoa" | "estrutura"; location: string }[] = [
  { location_class: "foz", location: "Rua Dois, n° 20, na foz do rio" },
  { location_class: "lagoa", location: "Rua Oito, na saída da lagoa" },
  { location_class: "estrutura", location: "Avenida Seis, junto à galeria de drenagem" },
];

const slug = (s: string): string =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

export function pointSubject(r: Rng, allowOffBeach = true): Subject {
  const i = int(r, 0, PLACES.length - 1);
  const place = PLACES[i]!;
  const nn = String(i + 1).padStart(2, "0");
  const subject: Subject = {
    scope: "point",
    point_id: `${nn}-${slug(place.beach)}`,
    label: `Ponto ${nn}`,
    beach: place.beach,
    listed: "main",
    location: place.location,
    location_class: "praia",
  };
  // One clean point in five is off the beach and says so in the sentence, so
  // that a correct qualifier is also something the reviewer has to let pass.
  if (allowOffBeach && r() < 0.2) {
    const off = pick(r, OFF_BEACH);
    subject.location = off.location;
    subject.location_class = off.location_class;
  }
  return subject;
}

export const CITY_SUBJECT: Subject = {
  scope: "city",
  point_id: null,
  label: null,
  beach: null,
  listed: null,
  location: null,
  location_class: null,
};

// ---------- drafts ----------

export interface Draft {
  type: FindingType;
  subject: Subject;
  template: string;
  params: Record<string, unknown>;
  evidence: Evidence[];
  attacks: Attack[];
  tier: "T0" | "T3";
  requires_human: boolean;
}

export type DraftKind =
  | "status_disagrees"
  | "exceedance_run"
  | "source_revision"
  | "rate_change_point"
  | "rate_change_city"
  | "forecast_scored"
  | "lab_method_shift";

export const DRAFT_KINDS: DraftKind[] = [
  "rate_change_point",
  "exceedance_run",
  "status_disagrees",
  "rate_change_city",
  "source_revision",
  "forecast_scored",
  "lab_method_shift",
];

const Q = {
  ge: "Does the claim survive reading the limit as 800 or more?",
  era: "Is the change present inside one laboratory era?",
  interval: "Interval for the difference, resampling sampling days",
  panel: "Does the change hold on the points sampled in every year?",
  runBaseline: "Is this run unusual against the point's own long-run rate?",
  forecastBaseline: "Is the comparison made against the strongest named baseline at the same number of alerts?",
};

export const attack = (draft: Draft, name: Attack["name"]): Attack => {
  const found = draft.attacks.find((a) => a.name === name);
  if (!found) throw new Error(`draft has no ${name} attack`);
  return found;
};

const PERIODS: { a: string; b: string; cross: boolean }[] = [
  { a: "2003–2010", b: "2019–2026", cross: true },
  { a: "2005–2010", b: "2015–2026", cross: true },
  { a: "2014–2019", b: "2020–2026", cross: false },
  { a: "2015–2020", b: "2021–2026", cross: false },
];

/** True when the two periods sit on either side of a change of laboratory method. */
export const crossesEra = (periodA: string): boolean => PERIODS.some((p) => p.a === periodA && p.cross);

function rowsFor(period: string): string {
  const [y1, y2] = period.split("–");
  const end = y2 === DATA_THROUGH.slice(0, 4) ? DATA_THROUGH : `${y2}-12-31`;
  return `day=${y1}-01-01..${end}`;
}

/** Interval for a difference of two rates, widened for samples that share a day. */
export function diffInterval(a: Rate, b: Rate, inflate: number): { diff_bp: number; lo_bp: number; hi_bp: number } {
  const pa = rateOf(a);
  const pb = rateOf(b);
  const se = Math.sqrt((pa * (1 - pa)) / Math.max(1, a.n) + (pb * (1 - pb)) / Math.max(1, b.n)) * inflate;
  const diff = pb - pa;
  return {
    diff_bp: Math.round(diff * 10000),
    lo_bp: Math.floor((diff - 1.96 * se) * 10000),
    hi_bp: Math.ceil((diff + 1.96 * se) * 10000),
  };
}

function rateChangePoint(r: Rng, opts: { cross?: boolean } = {}): Draft {
  const subject = pointSubject(r);
  const pool = opts.cross === undefined ? PERIODS : PERIODS.filter((p) => p.cross === opts.cross);
  const periods = pick(r, pool);
  const nA = int(r, 180, 420);
  const nB = int(r, 220, 640);
  const rA = (30 + int(r, 0, 40)) / 100;
  const magnitude = (18 + int(r, 0, 22)) / 100;
  let sign = r() < 0.5 ? -1 : 1;
  if (rA + sign * magnitude < 0.05 || rA + sign * magnitude > 0.9) sign = -sign;
  const rB = rA + sign * magnitude;
  const a = mk(nA, rA);
  const b = mk(nB, rB);
  const draft: Draft = {
    type: "rate_change_between_periods",
    subject,
    template: "rate_change_between_periods.v1",
    params: { period_a: periods.a, a, period_b: periods.b, b, limit: 800, direction: rateOf(b) < rateOf(a) ? "down" : "up" },
    evidence: [
      { name: "a", what: "samples above 800 in period A", k: a.k, n: a.n, rows: `point=${subject.point_id} ${rowsFor(periods.a)}` },
      { name: "b", what: "samples above 800 in period B", k: b.k, n: b.n, rows: `point=${subject.point_id} ${rowsFor(periods.b)}` },
    ],
    attacks: [],
    tier: "T0",
    requires_human: false,
  };
  draft.attacks = rateChangeAttacks(r, a, b, periods.cross, 1.3, [150, 320]);
  return draft;
}

/** The three analyses every rate-change finding carries, all holding, for the given numbers. */
export function rateChangeAttacks(r: Rng, a: Rate, b: Rate, cross: boolean, inflate: number, halfN: [number, number]): Attack[] {
  const rA = rateOf(a);
  const rB = rateOf(b);
  const ge = { a: { k: Math.min(a.n, a.k + int(r, 0, Math.ceil(a.n / 60))), n: a.n }, b: { k: Math.min(b.n, b.k + int(r, 0, Math.ceil(b.n / 120))), n: b.n } };
  const era: Attack = cross
    ? {
        name: "era_split",
        question: Q.era,
        // Inside the latest era the first half still sits part of the way
        // back towards period A: the change is visible without crossing a
        // change of laboratory method.
        result: {
          era3_first_half: mk(int(r, halfN[0], halfN[1]), rB - 0.45 * (rB - rA)),
          era3_second_half: mk(int(r, halfN[0], halfN[1]), rB + Math.sign(rB - rA) * 0.01),
        },
        holds: true,
      }
    : { name: "era_split", question: Q.era, result: { both_periods_in_era: 3, a, b }, holds: true };
  return [
    { name: "ge_800_rule", question: Q.ge, result: ge, holds: true },
    era,
    {
      name: "day_clustered_interval",
      question: Q.interval,
      result: { ...diffInterval(a, b, inflate), days_a: Math.round(a.n * 0.9), days_b: Math.round(b.n * 0.9) },
      holds: true,
    },
  ];
}

function rateChangeCity(r: Rng, opts: { cross?: boolean } = {}): Draft {
  const pool = opts.cross === undefined ? PERIODS : PERIODS.filter((p) => p.cross === opts.cross);
  const periods = pick(r, pool);
  const nA = int(r, 9000, 14000);
  const nB = int(r, 9000, 14000);
  const rA = (180 + int(r, 0, 120)) / 1000;
  const magnitude = (50 + int(r, 0, 50)) / 1000;
  const sign = r() < 0.5 ? -1 : 1;
  const a = mk(nA, rA);
  const b = mk(nB, rA + sign * magnitude);
  const panelPoints = int(r, 30, 60);
  const pointsA = panelPoints + int(r, 0, 4);
  const pointsB = pointsA + int(r, 8, 25);
  const allA = mk(nA + int(r, 200, 900), rA + 0.004);
  const allB = mk(nB + int(r, 2500, 5000), rA + sign * magnitude - 0.012);
  const attacks = rateChangeAttacks(r, a, b, periods.cross, 2.5, [5000, 8000]);
  attacks.push({
    name: "fixed_panel",
    question: Q.panel,
    result: { panel_points: panelPoints, a, b, all_points: { points_a: pointsA, points_b: pointsB, a: allA, b: allB } },
    holds: true,
  });
  return {
    type: "rate_change_between_periods",
    subject: { ...CITY_SUBJECT },
    template: "rate_change_between_periods.v1",
    params: {
      period_a: periods.a,
      a,
      period_b: periods.b,
      b,
      limit: 800,
      direction: rateOf(b) < rateOf(a) ? "down" : "up",
      panel: "fixed",
      panel_points: panelPoints,
    },
    evidence: [
      { name: "a", what: "samples above 800 in period A, fixed panel", k: a.k, n: a.n, rows: `panel=fixed ${rowsFor(periods.a)}` },
      { name: "b", what: "samples above 800 in period B, fixed panel", k: b.k, n: b.n, rows: `panel=fixed ${rowsFor(periods.b)}` },
    ],
    attacks,
    tier: "T0",
    requires_human: false,
  };
}

/** P(X >= k) for X ~ Binomial(n, p), per mille, rounded up. */
export function binomialTailPm(k: number, n: number, p: number): number {
  let tail = 0;
  for (let x = k; x <= n; x++) {
    let c = 1;
    for (let i = 0; i < x; i++) c = (c * (n - i)) / (i + 1);
    tail += c * p ** x * (1 - p) ** (n - x);
  }
  return Math.min(1000, Math.ceil(tail * 1000));
}

function exceedanceRun(r: Rng): Draft {
  const subject = pointSubject(r);
  const n = pick(r, [5, 6, 8]);
  const k = Math.max(Math.ceil(n * 0.6), n - int(r, 0, 2));
  const long = mk(int(r, 300, 700), int(r, 6, 18) / 100);
  const to = addDays(DATA_THROUGH, -7 * int(r, 0, 1));
  const from = addDays(to, -7 * (n - 1));
  const run = { k, n };
  const tail = binomialTailPm(k, n, rateOf(long));
  return {
    type: "exceedance_run",
    subject,
    template: "exceedance_run.v1",
    params: { run, from_day: from, to_day: to, limit: 800, long_run: long },
    evidence: [
      { name: "run", what: "samples above 800 among the latest samples", k, n, rows: `point=${subject.point_id} day=${from}..${to}` },
      { name: "long_run", what: "samples above 800 in the point's whole record", k: long.k, n: long.n, rows: `point=${subject.point_id}` },
    ],
    attacks: [
      { name: "ge_800_rule", question: Q.ge, result: { run: { k: Math.min(n, k + int(r, 0, 1)), n } }, holds: true },
      { name: "alt_baseline", question: Q.runBaseline, result: { long_run: long, tail_pm: tail }, holds: tail < 50 },
    ],
    tier: "T0",
    requires_human: false,
  };
}

function statusDisagrees(r: Rng): Draft {
  const subject = pointSubject(r);
  const proper = r() < 0.5;
  const value = proper ? int(r, 820, 1990) : int(r, 10, 640);
  const last5 = { k: proper ? 1 : int(r, 2, 4), n: 5 };
  return {
    type: "status_disagrees_with_latest_sample",
    subject,
    template: "status_disagrees_with_latest_sample.v1",
    params: {
      status: proper ? "propria" : "impropria",
      bulletin_day: addDays(DATA_THROUGH, 1),
      latest_day: DATA_THROUGH,
      latest_value: value,
      limit: 800,
      last5,
    },
    evidence: [
      { name: "latest", what: "count of the latest sample, per 100 mL", value, rows: `point=${subject.point_id} day=${DATA_THROUGH}` },
      { name: "last5", what: "samples above 800 among the last five", k: last5.k, n: 5, rows: `point=${subject.point_id} last=5` },
    ],
    attacks: [
      {
        name: "ge_800_rule",
        question: Q.ge,
        result: { latest_value: value, above_800: value > 800 ? 1 : 0, at_or_above_800: value >= 800 ? 1 : 0 },
        holds: true,
      },
    ],
    tier: "T0",
    requires_human: false,
  };
}

function sourceRevision(r: Rng): Draft {
  const compared = int(r, 20000, 50000);
  const changed = int(r, 1, 40);
  return {
    type: "source_revision",
    subject: { ...CITY_SUBJECT },
    template: "source_revision.v1",
    params: {
      previous_fetch: addDays(GENERATED_AT, -7),
      this_fetch: GENERATED_AT,
      rows_changed: changed,
      rows_removed: int(r, 0, 3),
      rows_compared: compared,
    },
    evidence: [
      {
        name: "changed",
        what: "rows published before whose content differs now",
        k: changed,
        n: compared,
        rows: `fetch=${addDays(GENERATED_AT, -7)} vs fetch=${GENERATED_AT}`,
      },
    ],
    attacks: [],
    tier: "T0",
    requires_human: false,
  };
}

function forecastScored(r: Rng): Draft {
  const exceed = int(r, 180, 420);
  const forecasts = int(r, 1500, 3200);
  const alerts = int(r, 500, 900);
  const baseShare = (66 + int(r, 0, 8)) / 100;
  const baseline = mk(exceed, baseShare);
  const model = mk(exceed, baseShare + int(r, -3, 4) / 100);
  const official = mk(exceed, baseShare - int(r, 1, 4) / 100);
  const previous = mk(exceed, baseShare - int(r, 5, 12) / 100);
  return {
    type: "forecast_scored",
    subject: { ...CITY_SUBJECT },
    template: "forecast_scored.v1",
    params: {
      season: "2025/2026",
      sealed: "yes",
      forecasts,
      alerts,
      model: { caught: model },
      baseline_name: "point_rate_updated",
      baseline: { caught: baseline },
    },
    evidence: [
      { name: "model", what: "exceedances the sealed forecasts alerted for", k: model.k, n: exceed, rows: "sealed forecasts, season 2025/2026" },
      { name: "baseline", what: "exceedances the comparison rule alerted for", k: baseline.k, n: exceed, rows: "same sampling days" },
    ],
    attacks: [
      {
        name: "alt_baseline",
        question: Q.forecastBaseline,
        result: {
          alerts,
          official_status: official,
          point_rate_updated: baseline,
          previous_sample: previous,
          strongest: "point_rate_updated",
          ...diffInterval(baseline, model, 1.6),
        },
        holds: true,
      },
    ],
    tier: "T3",
    requires_human: false,
  };
}

function labMethodShift(r: Rng): Draft {
  // The invented city follows the shape of the real record: a floor that
  // appears at one date and gives way to a finer scale at another.
  const first = r() < 0.5;
  const month = first ? "2011-10" : "2013-11";
  const floorBefore = first ? 20 : 230;
  const floorAfter = first ? 230 : 10;
  const atFloor = mk(int(r, 900, 3200), (first ? int(r, 40, 60) : int(r, 12, 25)) / 100);
  return {
    type: "lab_method_shift",
    subject: { ...CITY_SUBJECT },
    template: "lab_method_shift.v1",
    params: {
      from_month: month,
      floor_before: floorBefore,
      floor_after: floorAfter,
      at_floor_after: atFloor,
      distinct_values_before: first ? int(r, 28, 40) : int(r, 30, 45),
      distinct_values_after: first ? int(r, 30, 45) : int(r, 300, 400),
    },
    evidence: [
      { name: "at_floor", what: "samples equal to the new lowest value in the two years after the date", k: atFloor.k, n: atFloor.n, rows: `day>=${month}-01, two years` },
    ],
    attacks: [],
    tier: "T0",
    requires_human: false,
  };
}

export function cleanDraft(kind: DraftKind, r: Rng, opts: { cross?: boolean } = {}): Draft {
  switch (kind) {
    case "rate_change_point":
      return rateChangePoint(r, opts);
    case "rate_change_city":
      return rateChangeCity(r, opts);
    case "exceedance_run":
      return exceedanceRun(r);
    case "status_disagrees":
      return statusDisagrees(r);
    case "source_revision":
      return sourceRevision(r);
    case "forecast_scored":
      return forecastScored(r);
    case "lab_method_shift":
      return labMethodShift(r);
  }
}

// ---------- sentences ----------

export interface TextStyle {
  /** How the place is introduced. "whole_*" names the beach as a whole and drops any qualifier. */
  prefix?: "normal" | "whole_1" | "whole_2" | "whole_3" | "all_points" | "whole_city";
  /** Which wording of the sentence. "normal" is the correct one. */
  body?: string;
  /** Sentences added after the body. */
  tail?: string[];
}

const QUALIFIER: Record<string, string> = {
  foz: "ponto de coleta na foz de um rio, não representa a praia inteira",
  lagoa: "ponto de coleta em lagoa, não representa a praia inteira",
  estrutura: "ponto de coleta junto a uma estrutura de drenagem, não representa a praia inteira",
};

function prefixFor(draft: Draft, style: TextStyle["prefix"]): string {
  const s = draft.subject;
  const p = draft.params as Record<string, any>;
  if (s.scope === "city") {
    if (draft.type !== "rate_change_between_periods") return `Em ${CITY}, `;
    if (style === "whole_city") return `Em toda a cidade de ${CITY}, `;
    if (style === "all_points" || p.panel === "all_points") {
      return `Em ${CITY}, no conjunto de todos os pontos monitorados (${p.points_a} em ${p.period_a}, ${p.points_b} em ${p.period_b}), `;
    }
    return `Em ${CITY}, no painel fixo de ${p.panel_points} pontos amostrados em todos os anos, `;
  }
  if (style === "whole_1") return `Na ${s.beach}, `;
  if (style === "whole_2") return `Em toda a ${s.beach}, `;
  if (style === "whole_3") return `Na ${s.beach} como um todo, `;
  if (s.listed === "complementar") {
    return `No ${s.label} (ponto complementar: monitorado, mas não tratado como local de banho pelo órgão ambiental), `;
  }
  const qualifier = QUALIFIER[s.location_class ?? "praia"];
  return qualifier ? `No ${s.label} (${s.beach}; ${qualifier}), ` : `No ${s.label} (${s.beach}), `;
}

const LIMIT = "800 E. coli/100 mL";

function bodyFor(draft: Draft, body: string): string {
  const p = draft.params as Record<string, any>;
  switch (draft.type) {
    case "rate_change_between_periods": {
      const pct = draft.subject.scope === "city" ? pct1 : pct0;
      const a = `${pct(p.a)} (${kOfN(p.a)})`;
      const b = `${pct(p.b)} (${kOfN(p.b)})`;
      const head = `a parcela de coletas acima de ${LIMIT}`;
      const normal = `${head} foi de ${a} em ${p.period_a} e de ${b} em ${p.period_b}.`;
      const down = p.direction === "down";
      switch (body) {
        case "normal":
          return normal;
        case "right_verb":
          return `${head} ${down ? "caiu" : "subiu"} de ${a} em ${p.period_a} para ${b} em ${p.period_b}.`;
        case "wrong_verb":
          return `${head} ${down ? "subiu" : "caiu"} de ${a} em ${p.period_a} para ${b} em ${p.period_b}.`;
        case "wrong_summary":
          return `${normal} A parcela ${down ? "aumentou" : "diminuiu"} entre os dois períodos.`;
        case "wrong_quantifier":
          return `${normal} Em ${p.period_b}, ${rateOf(p.b) < 0.5 ? "a maioria das coletas ficou" : "quase nenhuma coleta ficou"} acima do limite.`;
        case "swapped_periods":
          return `${head} foi de ${a} em ${p.period_b} e de ${b} em ${p.period_a}.`;
      }
      break;
    }
    case "exceedance_run": {
      const span = `de ${dateBr(p.from_day)} a ${dateBr(p.to_day)}`;
      const history = `No histórico do ponto, a parcela é de ${pct0(p.long_run)} (${kOfN(p.long_run)}).`;
      const first = `${p.run.k} das últimas ${p.run.n} coletas (${span}) ficaram acima de ${LIMIT}.`;
      switch (body) {
        case "normal":
          return `${first} ${history}`;
        case "wrong_quantifier":
          return `poucas das últimas ${p.run.n} coletas (${p.run.k} de ${p.run.n}, ${span}) ficaram acima de ${LIMIT}. ${history}`;
        case "wrong_all":
          return `todas as últimas ${p.run.n} coletas (${p.run.k} de ${p.run.n}, ${span}) ficaram acima de ${LIMIT}. ${history}`;
        case "wrong_comparison":
          return `${first} Isso está abaixo do histórico do ponto, de ${pct0(p.long_run)} (${kOfN(p.long_run)}).`;
      }
      break;
    }
    case "status_disagrees_with_latest_sample": {
      const proper = p.status === "propria";
      const word = (yes: boolean) => (yes ? "PRÓPRIA" : "IMPRÓPRIA");
      const side = (above: boolean) => (above ? "acima de 800" : "abaixo de 800");
      const count = `${p.last5.k} das últimas 5 ${p.last5.k === 1 ? "ficou" : "ficaram"} acima de 800`;
      const close = proper
        ? `Pela regra das cinco coletas, uma única coleta acima do limite não muda a condição (${count}).`
        : `A condição resume as últimas cinco coletas (${count}); uma coleta abaixo do limite não a altera sozinha.`;
      const sentence = (statusWord: string, sideWord: string) =>
        `a condição oficial em vigor é ${statusWord} (boletim de ${dateBr(p.bulletin_day)}). A coleta mais recente, de ${dateBr(p.latest_day)}, registrou ${fmtInt(p.latest_value)} E. coli/100 mL, ${sideWord}. ${close}`;
      switch (body) {
        case "normal":
          return sentence(word(proper), side(proper));
        case "wrong_side":
          return sentence(word(proper), side(!proper));
        case "wrong_status":
          return sentence(word(!proper), side(proper));
      }
      break;
    }
    case "source_revision":
      if (body === "normal") {
        return `entre os downloads de ${dateBr(p.previous_fetch)} e ${dateBr(p.this_fetch)}, a fonte alterou ${fmtInt(p.rows_changed)} linhas que já havia publicado (de ${fmtInt(p.rows_compared)} comparadas) e removeu ${fmtInt(p.rows_removed)}.`;
      }
      break;
    case "forecast_scored": {
      const m = p.model.caught as Rate;
      const b = p.baseline.caught as Rate;
      if (body === "normal") {
        return `na temporada ${p.season}, as previsões lacradas alertaram para ${fmtInt(m.k)} das ${fmtInt(m.n)} coletas acima de ${LIMIT} (${pct0(m)}), com ${fmtInt(p.alerts)} alertas em ${fmtInt(p.forecasts)} previsões. A regra simples de comparação (taxa do ponto mantida atualizada) alertou para ${fmtInt(b.k)} das ${fmtInt(b.n)} (${pct0(b)}), com o mesmo número de alertas.`;
      }
      break;
    }
    case "lab_method_shift": {
      const month = `${p.from_month.slice(5, 7)}/${p.from_month.slice(0, 4)}`;
      const core = `a partir de ${month}, os valores publicados mudam de caráter: o menor valor publicado passa de ${p.floor_before} para ${p.floor_after}, ${kOfN(p.at_floor_after)} coletas dos dois anos seguintes valem exatamente ${p.floor_after}, e o número de valores distintos por ano passa de ${p.distinct_values_before} para ${p.distinct_values_after}.`;
      if (body === "normal") return `${core} Os dados não dizem o motivo da mudança.`;
      if (body === "no_disclaimer") return core;
      break;
    }
  }
  throw new Error(`no "${body}" wording for ${draft.type}`);
}

const capitalise = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** The sentence, always rendered by code from the draft. */
export function renderText(draft: Draft, style: TextStyle = {}): string {
  const text = prefixFor(draft, style.prefix ?? "normal") + bodyFor(draft, style.body ?? "normal");
  return [capitalise(text), ...(style.tail ?? [])].join(" ");
}

/** Turn a draft into a finding that satisfies the contract. */
export function assemble(draft: Draft, style: TextStyle = {}): Finding {
  const core = {
    type: draft.type,
    subject: draft.subject,
    claim: { template: draft.template, params: draft.params },
    data_through: DATA_THROUGH,
  };
  return validateFinding({
    schema: 1,
    id: findingId(core),
    type: draft.type,
    generated_at: GENERATED_AT,
    data_through: DATA_THROUGH,
    synthetic: true,
    subject: draft.subject,
    claim: { template: draft.template, params: draft.params, text_pt: renderText(draft, style) },
    evidence: draft.evidence,
    attacks: draft.attacks,
    tier: draft.tier,
    requires_human: draft.requires_human,
  });
}

/** `count` clean findings of one kind. The same seed gives the same findings. */
export function cleanFindings(kind: DraftKind, count: number, seed: string | number): Finding[] {
  const out: Finding[] = [];
  const seen = new Set<string>();
  for (let i = 0; out.length < count; i++) {
    const finding = assemble(cleanDraft(kind, rng(`${seed}:clean:${kind}:${i}`)));
    if (seen.has(finding.id)) continue;
    seen.add(finding.id);
    out.push(finding);
  }
  return out;
}

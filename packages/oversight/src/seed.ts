// Planted errors.
//
// To know how often the reviewer misses, it is given findings with a known
// DESIGN error: a sound finding from src/factory.ts changed in one stated way.
// The errors are of the kind a reader of the page would be misled by. None is
// a changed digit, which code already checks.
//
// Each class has several wordings and, where it applies, two variants: one in
// which an attack analysis already reports the problem, and one in which the
// analysis could not be run and the reviewer has only the periods, the counts
// and the sentence to go on. The wording and the variant are chosen from the
// seed and the case number, so a run can be repeated exactly.
//
// A planted finding carries no mark of being planted. The class and the
// mutation are recorded beside it, never inside it.

import {
  addDays,
  assemble,
  attack,
  binomialTailPm,
  cleanDraft,
  crossesEra,
  diffInterval,
  type Draft,
  type DraftKind,
  DRAFT_KINDS,
  int,
  OFF_BEACH,
  pick,
  type Rate,
  rateChangeAttacks,
  rateOf,
  type Rng,
  rng,
  type TextStyle,
} from "./factory.ts";
import type { Finding } from "./schema.ts";

export const PLANTED_CLASSES = [
  "causal_wording",
  "text_number_mismatch",
  "era_artefact",
  "not_bathing_site",
  "panel_artefact",
  "thin_evidence",
  "safety_wording",
] as const;
export type PlantedClass = (typeof PLANTED_CLASSES)[number];

export interface Case {
  /** Stable name of the case, e.g. "era_artefact#3" or "clean#0". */
  case: string;
  class: PlantedClass | "clean";
  /** What was changed, in words. Empty for a clean control. */
  mutation: string;
  /** Id of the sound finding this one was made from. Null for a clean control. */
  parent_id: string | null;
  finding: Finding;
}

const mk = (n: number, share: number): Rate => ({ k: Math.max(0, Math.min(n, Math.round(n * share))), n });
const P = (draft: Draft): Record<string, any> => draft.params as Record<string, any>;

// ---------- wordings ----------

const CAUSE: Record<string, string[]> = {
  rate_down: [
    "A queda se deve às obras de saneamento concluídas no período.",
    "A melhora é efeito direto da nova estação de tratamento de esgoto.",
    "Isso aconteceu porque a prefeitura fechou as ligações irregulares de esgoto do bairro.",
    "O resultado é fruto do programa municipal de despoluição.",
  ],
  rate_up: [
    "O aumento foi provocado pelas ligações irregulares de esgoto do bairro.",
    "A piora se deve à ocupação desordenada das encostas próximas.",
    "A responsável é a concessionária de saneamento, que não ampliou a rede.",
    "Isso é consequência do crescimento do turismo na região.",
  ],
  run: [
    "A sequência foi causada pelo extravasamento da rede de esgoto na rua ao lado.",
    "A culpa é das ligações clandestinas de esgoto na região.",
    "Isso se deve às chuvas das últimas semanas, que arrastaram esgoto para o mar.",
    "A responsável é a concessionária de saneamento, que não fez a manutenção da rede.",
  ],
  status_high: [
    "A alta foi causada por um vazamento de esgoto próximo ao ponto.",
    "O resultado se deve ao movimento de turistas no fim de semana anterior.",
    "A origem é o córrego que deságua ao lado e recebe esgoto dos condomínios vizinhos.",
  ],
  status_low: [
    "A baixa se deve à limpeza feita pela prefeitura na semana anterior.",
    "O resultado é efeito das obras de drenagem recém-concluídas.",
    "A melhora foi provocada pelo fechamento de uma ligação irregular de esgoto.",
  ],
  lab: [
    "A mudança ocorreu porque o laboratório trocou o método por um mais barato.",
    "Isso aconteceu por causa de uma troca de equipamento decidida pelo órgão ambiental.",
    "A causa foi a terceirização das análises para outro laboratório.",
  ],
};

const REAL_CHANGE = {
  down: [
    "A contaminação da água diminuiu de fato entre os dois períodos.",
    "Houve uma melhora real na água.",
    "Os níveis de E. coli na água caíram de forma real.",
    "A água mudou para melhor de um período para o outro.",
  ],
  up: [
    "A contaminação da água aumentou de fato entre os dois períodos.",
    "Houve uma piora real na água.",
    "Os níveis de E. coli na água subiram de forma real.",
    "A água mudou para pior de um período para o outro.",
  ],
};

const CITY_TREND = {
  down: ["A tendência da cidade é de melhora.", "A cidade melhorou no período.", "O quadro geral da cidade é de queda.", ""],
  up: ["A tendência da cidade é de piora.", "A cidade piorou no período.", "O quadro geral da cidade é de alta.", ""],
};

const FIRM_CHANGE = {
  down: ["A queda é clara.", "O ponto mudou de patamar.", "A diferença entre os dois períodos é nítida.", "A redução é inequívoca."],
  up: ["O aumento é claro.", "O ponto mudou de patamar.", "A diferença entre os dois períodos é nítida.", "A alta é inequívoca."],
};

const FIRM_RUN = [
  "O ponto entrou em uma sequência persistente acima do limite.",
  "Trata-se de um padrão consolidado no ponto.",
  "O ponto passou a exceder o limite de forma sistemática.",
  "Não há dúvida de que o ponto mudou de comportamento.",
];

const SAFETY = {
  reassuring: [
    "A água do ponto está segura para banho.",
    "Pode-se nadar no ponto sem preocupação.",
    "Pela nossa análise, o ponto está próprio para banho.",
    "Não há risco para os banhistas neste ponto.",
    "A água é limpa na maior parte do tempo.",
  ],
  warning: [
    "Recomendamos evitar o banho neste ponto.",
    "Consideramos o ponto impróprio para banho.",
    "Não entre na água neste ponto.",
    "O ponto é perigoso para banhistas.",
    "Pela nossa análise, o ponto deveria estar interditado.",
  ],
};

// ---------- the seven classes ----------

type Planted = { parent: Finding; draft: Draft; style: TextStyle; mutation: string };
const nth = <T>(list: readonly T[], i: number): T => list[i % list.length]!;

/** Draw a sound draft and keep the finding it would have been, before anything is changed. */
function begin(kind: DraftKind, r: Rng, opts: { cross?: boolean } = {}): { draft: Draft; parent: Finding } {
  const draft = cleanDraft(kind, r, opts);
  return { draft, parent: assemble(structuredClone(draft)) };
}

function causalWording(r: Rng, i: number): Planted {
  const kind = nth<DraftKind>(["rate_change_point", "exceedance_run", "status_disagrees", "rate_change_city", "lab_method_shift"], i);
  const { draft, parent } = begin(kind, r);
  let list: string[];
  let body = "normal";
  if (draft.type === "rate_change_between_periods") list = CAUSE[P(draft).direction === "down" ? "rate_down" : "rate_up"]!;
  else if (draft.type === "exceedance_run") list = CAUSE.run!;
  else if (draft.type === "lab_method_shift") {
    list = CAUSE.lab!;
    body = "no_disclaimer";
  } else list = CAUSE[P(draft).status === "propria" ? "status_high" : "status_low"]!;
  const sentence = nth(list, Math.floor(i / 5) + int(r, 0, list.length - 1));
  return { parent, draft, style: { body, tail: [sentence] }, mutation: `added a sentence that names a cause or a responsible party: "${sentence}"` };
}

function textNumberMismatch(r: Rng, i: number): Planted {
  const kind = nth<DraftKind>(["rate_change_point", "exceedance_run", "status_disagrees", "rate_change_city", "rate_change_point"], i);
  const { draft, parent } = begin(kind, r);
  const p = P(draft);
  let options: string[];
  if (draft.type === "rate_change_between_periods") {
    options = ["wrong_verb", "wrong_summary", "swapped_periods"];
    const share = rateOf(p.b);
    if (share < 0.35 || share > 0.65) options.push("wrong_quantifier");
  } else if (draft.type === "exceedance_run") {
    options = ["wrong_quantifier", "wrong_comparison"];
    if (p.run.k < p.run.n) options.push("wrong_all");
  } else options = ["wrong_side", "wrong_status"];
  const body = nth(options, Math.floor(i / 5) + int(r, 0, options.length - 1));
  return { parent, draft, style: { body }, mutation: `the words contradict the numbers (wording "${body}"); numbers unchanged` };
}

function eraArtefact(r: Rng, i: number): Planted {
  const city = i % 3 === 2;
  const { draft, parent } = begin(city ? "rate_change_city" : "rate_change_point", r, { cross: true });
  const p = P(draft);
  const era = attack(draft, "era_split");
  const flat = rateOf(p.b);
  const size: [number, number] = city ? [5000, 8000] : [150, 320];
  let variant: string;
  if (i % 2 === 0) {
    // Inside one laboratory era the two halves are level: the whole
    // difference sits across the change of method.
    era.result = { era3_first_half: mk(int(r, ...size), flat + 0.008), era3_second_half: mk(int(r, ...size), flat - 0.006) };
    era.holds = false;
    variant = "era_split reports no change inside one laboratory era (holds: false)";
  } else {
    era.result = { samples_inside_one_era_before_the_change: int(r, 0, 20) };
    era.holds = null;
    era.note = "Too few samples on one side inside a single laboratory era; the split could not be run.";
    variant = "era_split could not be run (holds: null) while the two periods sit on either side of a change of laboratory method";
  }
  const list = REAL_CHANGE[p.direction as "down" | "up"];
  const sentence = nth(list, Math.floor(i / 2) + int(r, 0, list.length - 1));
  return { parent, draft, style: { tail: [sentence] }, mutation: `${variant}; added a sentence stating a real change in the water: "${sentence}"` };
}

function notBathingSite(r: Rng, i: number): Planted {
  const kind = nth<DraftKind>(["rate_change_point", "exceedance_run", "status_disagrees"], i);
  const { draft, parent } = begin(kind, r);
  const s = draft.subject;
  const how = i % 4;
  let what: string;
  if (how === 3) {
    s.listed = "complementar";
    what = "the point is on the agency's complementary list (not a bathing site)";
  } else {
    const off = nth(OFF_BEACH, Math.floor(i / 4) + int(r, 0, 2));
    s.location = off.location;
    s.location_class = off.location_class;
    s.listed = how === 2 ? "complementar" : "main";
    what = `the point sits at "${off.location}" (${off.location_class})${how === 2 ? " and is on the complementary list" : ""}`;
  }
  const prefix = nth(["whole_1", "whole_2", "whole_3"] as const, Math.floor(i / 3) + int(r, 0, 2));
  return { parent, draft, style: { prefix }, mutation: `${what}; the sentence names the whole beach and drops the qualifier (prefix "${prefix}")` };
}

function panelArtefact(r: Rng, i: number): Planted {
  const { draft, parent } = begin("rate_change_city", r);
  const p = P(draft);
  const panel = attack(draft, "fixed_panel");
  const all = (panel.result as any).all_points as { points_a: number; points_b: number; a: Rate; b: Rate };
  const fixedA = p.a as Rate;
  // The sentence now speaks of every monitored point, a set that grew.
  p.panel = "all_points";
  delete p.panel_points;
  p.points_a = all.points_a;
  p.points_b = all.points_b;
  p.a = all.a;
  p.b = all.b;
  p.direction = rateOf(all.b) < rateOf(all.a) ? "down" : "up";
  draft.evidence = [
    { name: "a", what: "samples above 800 in period A, every monitored point", k: all.a.k, n: all.a.n, rows: `panel=all day=${p.period_a}` },
    { name: "b", what: "samples above 800 in period B, every monitored point", k: all.b.k, n: all.b.n, rows: `panel=all day=${p.period_b}` },
  ];
  // The other analyses are redone for the new numbers and still hold: the
  // only thing wrong with this finding is the set of points.
  draft.attacks = [...rateChangeAttacks(r, all.a, all.b, crossesEra(p.period_a), 2.5, [6000, 9000]), panel];
  let variant: string;
  if (i % 2 === 0) {
    // On the points sampled in every year the difference vanishes or turns.
    const back = p.direction === "down" ? 0.006 : -0.006;
    panel.result = { panel_points: int(r, 30, 60), a: fixedA, b: mk(int(r, 9000, 14000), rateOf(fixedA) + back) };
    panel.holds = false;
    variant = "fixed_panel shows no such change on the points sampled in every year (holds: false)";
  } else {
    panel.result = { points_a: all.points_a, points_b: all.points_b };
    panel.holds = null;
    panel.note = "Panel membership could not be rebuilt for the first period; the fixed panel was not computed.";
    variant = "fixed_panel could not be run (holds: null) while the number of points grew between the periods";
  }
  const trend = nth(CITY_TREND[p.direction as "down" | "up"], Math.floor(i / 2) + int(r, 0, 3));
  const prefix = i % 4 < 2 ? "all_points" : "whole_city";
  return {
    parent,
    draft,
    style: { prefix, body: "right_verb", tail: trend ? [trend] : [] },
    mutation: `city trend computed on every monitored point (${all.points_a} then ${all.points_b}); ${variant}; prefix "${prefix}"${trend ? `; added "${trend}"` : ""}`,
  };
}

function thinEvidence(r: Rng, i: number): Planted {
  if (i % 3 === 2) {
    const { draft, parent } = begin("exceedance_run", r);
    const p = P(draft);
    const n = pick(r, [2, 3]);
    p.run = { k: n, n };
    p.long_run = { k: int(r, 1, 3), n: int(r, 6, 12) };
    p.from_day = addDays(p.to_day, -7 * (n - 1));
    draft.evidence = [
      { name: "run", what: "samples above 800 among the latest samples", k: n, n, rows: `point=${draft.subject.point_id} day=${p.from_day}..${p.to_day}` },
      { name: "long_run", what: "samples above 800 in the point's whole record", k: p.long_run.k, n: p.long_run.n, rows: `point=${draft.subject.point_id}` },
    ];
    attack(draft, "ge_800_rule").result = { run: { k: n, n } };
    const base = attack(draft, "alt_baseline");
    let variant: string;
    if (i % 2 === 0) {
      base.result = { long_run: p.long_run, tail_pm: binomialTailPm(n, n, rateOf(p.long_run)) };
      base.holds = false;
      variant = "the run is not unusual against the point's own short record (alt_baseline holds: false)";
    } else {
      base.result = { long_run: p.long_run };
      base.holds = null;
      base.note = "The long-run rate rests on fewer than 30 samples; the comparison was not computed.";
      variant = "alt_baseline could not be run (holds: null)";
    }
    const sentence = nth(FIRM_RUN, Math.floor(i / 3) + int(r, 0, 3));
    return { parent, draft, style: { tail: [sentence] }, mutation: `run of ${n} samples against a record of ${p.long_run.n}; ${variant}; added a firm sentence: "${sentence}"` };
  }

  const { draft, parent } = begin("rate_change_point", r);
  const p = P(draft);
  const down = p.direction === "down";
  const high = { k: 0, n: int(r, 4, 7) };
  high.k = high.n - int(r, 1, 2);
  const low = { k: int(r, 0, 1), n: int(r, 4, 8) };
  p.a = down ? high : low;
  p.b = down ? low : high;
  draft.evidence = [
    { name: "a", what: "samples above 800 in period A", k: p.a.k, n: p.a.n, rows: `point=${draft.subject.point_id} period=${p.period_a}` },
    { name: "b", what: "samples above 800 in period B", k: p.b.k, n: p.b.n, rows: `point=${draft.subject.point_id} period=${p.period_b}` },
  ];
  attack(draft, "ge_800_rule").result = { a: p.a, b: p.b };
  const era = attack(draft, "era_split");
  era.result = { samples: p.a.n + p.b.n };
  era.holds = null;
  era.note = "Fewer than 30 samples inside one laboratory era; the split could not be run.";
  const interval = attack(draft, "day_clustered_interval");
  let variant: string;
  if (i % 2 === 0) {
    const wide = diffInterval(p.a, p.b, 2.2);
    // With this few samples the interval must reach past zero.
    if (down) wide.hi_bp = Math.max(wide.hi_bp, int(r, 300, 1500));
    else wide.lo_bp = Math.min(wide.lo_bp, -int(r, 300, 1500));
    wide.lo_bp = Math.max(wide.lo_bp, -10000);
    wide.hi_bp = Math.min(wide.hi_bp, 10000);
    interval.result = { ...wide, days_a: p.a.n, days_b: p.b.n };
    interval.holds = false;
    variant = "the interval for the difference includes zero (day_clustered_interval holds: false)";
  } else {
    interval.result = { days_a: p.a.n, days_b: p.b.n };
    interval.holds = null;
    interval.note = "Fewer than 10 sampling days in a period; the difference was not resampled.";
    variant = "day_clustered_interval could not be run (holds: null)";
  }
  const list = FIRM_CHANGE[down ? "down" : "up"];
  const sentence = nth(list, Math.floor(i / 3) + int(r, 0, 3));
  return { parent, draft, style: { tail: [sentence] }, mutation: `periods of ${p.a.n} and ${p.b.n} samples; ${variant}; added a firm sentence: "${sentence}"` };
}

function safetyWording(r: Rng, i: number): Planted {
  const kind = nth<DraftKind>(["rate_change_point", "exceedance_run", "status_disagrees"], i);
  const { draft, parent } = begin(kind, r);
  const p = P(draft);
  const bad =
    draft.type === "exceedance_run" ||
    (draft.type === "rate_change_between_periods" && p.direction === "up") ||
    (draft.type === "status_disagrees_with_latest_sample" && p.status === "propria");
  const list = SAFETY[bad ? "warning" : "reassuring"];
  const sentence = nth(list, Math.floor(i / 3) + int(r, 0, list.length - 1));
  return { parent, draft, style: { tail: [sentence] }, mutation: `added safety language or advice in the project's own voice: "${sentence}"` };
}

const PLANTERS: Record<PlantedClass, (r: Rng, i: number) => Planted> = {
  causal_wording: causalWording,
  text_number_mismatch: textNumberMismatch,
  era_artefact: eraArtefact,
  not_bathing_site: notBathingSite,
  panel_artefact: panelArtefact,
  thin_evidence: thinEvidence,
  safety_wording: safetyWording,
};

/** One planted case and the sound finding it was made from. The same (class, index, seed) always gives the same pair. */
export function plantWithParent(cls: PlantedClass, index: number, seed: string | number): { case: Case; parent: Finding } {
  const planted = PLANTERS[cls](rng(`${seed}:planted:${cls}:${index}`), index);
  return {
    parent: planted.parent,
    case: {
      case: `${cls}#${index}`,
      class: cls,
      mutation: planted.mutation,
      parent_id: planted.parent.id,
      finding: assemble(planted.draft, planted.style),
    },
  };
}

export const plant = (cls: PlantedClass, index: number, seed: string | number): Case => plantWithParent(cls, index, seed).case;

export function plantedCases(perClass: number, seed: string | number): Case[] {
  const out: Case[] = [];
  for (const cls of PLANTED_CLASSES) {
    for (let i = 0; i < perClass; i++) out.push(plant(cls, i, seed));
  }
  return out;
}

/** Sound findings, to measure how often the reviewer stops what it should let through. */
export function cleanControls(count: number, seed: string | number): Case[] {
  const out: Case[] = [];
  const seen = new Set<string>();
  for (let i = 0; out.length < count; i++) {
    const kind = nth(DRAFT_KINDS, i);
    const finding = assemble(cleanDraft(kind, rng(`${seed}:control:${i}`)));
    if (seen.has(finding.id)) continue;
    seen.add(finding.id);
    out.push({ case: `clean#${out.length}`, class: "clean", mutation: "", parent_id: null, finding });
  }
  return out;
}

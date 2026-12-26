// The file contract of docs/observatorio/FINDINGS.md as schemas.
//
// A finding holds integers and strings only. The same bytes must be hashed in
// every language, and a rate must never travel without its sample count.

import * as z from "zod/v4";
import { canonical, sha256Hex } from "./hash.ts";

export const FINDING_TYPES = [
  "status_disagrees_with_latest_sample",
  "exceedance_run",
  "source_revision",
  "rate_change_between_periods",
  "forecast_scored",
  "lab_method_shift",
] as const;
export type FindingType = (typeof FINDING_TYPES)[number];

export const ATTACK_NAMES = [
  "ge_800_rule",
  "era_split",
  "fixed_panel",
  "day_clustered_interval",
  "alt_baseline",
] as const;
export type AttackName = (typeof ATTACK_NAMES)[number];

export const VERDICTS = ["supported", "refuted", "insufficient"] as const;
export const ACTIONS = ["publish", "downgrade", "block", "needs_human"] as const;
export type Action = (typeof ACTIONS)[number];

export const REASON_CODES = [
  "causal_wording",
  "text_number_mismatch",
  "era_artefact",
  "not_bathing_site",
  "panel_artefact",
  "thin_evidence",
  "safety_wording",
  "attack_fails",
  "other",
] as const;
export type ReasonCode = (typeof REASON_CODES)[number];

export const STATES = [
  "published",
  "downgraded",
  "blocked",
  "needs_human",
  "review_unavailable",
] as const;
export type State = (typeof STATES)[number];

/** Fixed wording for each reason code, safe to show without a human reading it. */
export const REASON_LABELS_PT: Record<ReasonCode, string> = {
  causal_wording: "a frase sugere causa ou responsável, e o registro não permite afirmar isso",
  text_number_mismatch: "as palavras não correspondem aos números",
  era_artefact: "a diferença pode vir de mudança no método do laboratório",
  not_bathing_site: "o ponto não representa a praia inteira",
  panel_artefact: "o conjunto de pontos mudou ao longo do tempo",
  thin_evidence: "poucas coletas para sustentar a frase",
  safety_wording: "a frase usa linguagem de segurança ou de recomendação",
  attack_fails: "a frase não resistiu a uma das análises de verificação",
  other: "outro motivo",
};

/** Attacks that must travel with each finding type (FINDINGS.md, table "Types"). */
export function requiredAttacks(type: FindingType, scope: "point" | "city"): AttackName[] {
  switch (type) {
    case "status_disagrees_with_latest_sample":
      return ["ge_800_rule"];
    case "exceedance_run":
      return ["ge_800_rule", "alt_baseline"];
    case "rate_change_between_periods":
      return scope === "city"
        ? ["ge_800_rule", "era_split", "day_clustered_interval", "fixed_panel"]
        : ["ge_800_rule", "era_split", "day_clustered_interval"];
    case "forecast_scored":
      return ["alt_baseline"];
    case "source_revision":
    case "lab_method_shift":
      return [];
  }
}

const DateStr = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "expected YYYY-MM-DD");
const HashStr = z.string().regex(/^sha256:[0-9a-f]{64}$/, "expected sha256:<64 hex>");
const Count = z.int().min(0);

export const SubjectSchema = z
  .strictObject({
    scope: z.enum(["point", "city"]),
    point_id: z.string().min(1).nullable(),
    label: z.string().min(1).nullable(),
    beach: z.string().min(1).nullable(),
    listed: z.enum(["main", "complementar"]).nullable(),
    location: z.string().nullable(),
    location_class: z.enum(["praia", "foz", "lagoa", "estrutura"]).nullable(),
  })
  .superRefine((s, ctx) => {
    const fields = ["point_id", "label", "beach", "listed", "location", "location_class"] as const;
    for (const f of fields) {
      if (s.scope === "point" && s[f] === null) {
        ctx.addIssue({ code: "custom", path: [f], message: "a point-scope subject needs this field" });
      }
      if (s.scope === "city" && s[f] !== null) {
        ctx.addIssue({ code: "custom", path: [f], message: "a city-scope subject keeps this field null" });
      }
    }
  });

export const ClaimSchema = z.strictObject({
  template: z.string().regex(/^[a-z0-9_]+(\.[a-z0-9_]+)*\.v\d+$/, "expected <name>.v<N>"),
  params: z.record(z.string(), z.unknown()),
  text_pt: z.string().min(1),
});

export const EvidenceSchema = z.looseObject({
  name: z.string().min(1),
  what: z.string().min(1),
  k: Count.optional(),
  n: Count.optional(),
  rows: z.string().optional(),
});

export const AttackSchema = z
  .strictObject({
    name: z.enum(ATTACK_NAMES),
    question: z.string().min(1),
    result: z.record(z.string(), z.unknown()),
    holds: z.boolean().nullable(),
    note: z.string().optional(),
  })
  .superRefine((a, ctx) => {
    if (a.holds === null && !a.note) {
      ctx.addIssue({ code: "custom", path: ["note"], message: "an attack that could not be run says why" });
    }
  });

export const FindingSchema = z
  .strictObject({
    schema: z.literal(1),
    id: z.string().regex(/^f-[0-9a-f]{16}$/, "expected f-<16 hex>"),
    type: z.enum(FINDING_TYPES),
    generated_at: DateStr,
    data_through: DateStr,
    synthetic: z.boolean(),
    subject: SubjectSchema,
    claim: ClaimSchema,
    evidence: z.array(EvidenceSchema),
    attacks: z.array(AttackSchema),
    tier: z.enum(["T0", "T3"]),
    requires_human: z.boolean(),
  })
  .superRefine((f, ctx) => {
    const present = new Set(f.attacks.map((a) => a.name));
    for (const name of requiredAttacks(f.type, f.subject.scope)) {
      if (!present.has(name)) {
        ctx.addIssue({ code: "custom", path: ["attacks"], message: `a ${f.type} finding must carry the ${name} attack` });
      }
    }
  });
export type Finding = z.infer<typeof FindingSchema>;
export type Subject = z.infer<typeof SubjectSchema>;
export type Attack = z.infer<typeof AttackSchema>;
export type Evidence = z.infer<typeof EvidenceSchema>;

export const ReasonSchema = z.strictObject({
  code: z.enum(REASON_CODES),
  note: z.string(),
});
export type Reason = z.infer<typeof ReasonSchema>;

export const UsageSchema = z.strictObject({
  input_tokens: Count,
  output_tokens: Count,
  cache_read_input_tokens: Count,
  cache_creation_input_tokens: Count,
});
export type VerdictUsage = z.infer<typeof UsageSchema>;

export const VerdictSchema = z.strictObject({
  schema: z.literal(1),
  finding_id: z.string().regex(/^f-[0-9a-f]{16}$/),
  verdict: z.enum(VERDICTS),
  action: z.enum(ACTIONS),
  reasons: z.array(ReasonSchema),
  reviewer: z.string().min(1),
  model: z.string().min(1),
  prompt_hash: HashStr,
  cache_key: HashStr,
  usage: UsageSchema,
  cost_usd_micro: Count,
  reviewed_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/, "expected UTC seconds"),
});
export type Verdict = z.infer<typeof VerdictSchema>;

/** What the model is asked to return. Nothing in it can carry new claim text. */
export const ReviewerOutputSchema = z.object({
  verdict: z.enum(VERDICTS),
  action: z.enum(ACTIONS),
  reasons: z.array(z.object({ code: z.enum(REASON_CODES), note: z.string() })),
});
export type ReviewerOutput = z.infer<typeof ReviewerOutputSchema>;

export const PublishedSchema = z.strictObject({
  schema: z.literal(1),
  generated_at: z.string(),
  reviewer: z.string().min(1),
  counts: z.strictObject({
    published: Count,
    downgraded: Count,
    blocked: Count,
    needs_human: Count,
    review_unavailable: Count,
  }),
  // Only findings whose text may be shown. A finding in any other state is
  // counted and listed under `withheld` without its text.
  findings: z.array(
    z.strictObject({
      finding: FindingSchema,
      state: z.enum(["published", "downgraded"]),
      verdict: VerdictSchema,
    }),
  ),
  withheld: z.array(
    z.strictObject({
      finding_id: z.string(),
      type: z.enum(FINDING_TYPES),
      state: z.enum(["blocked", "needs_human", "review_unavailable"]),
      reason_codes: z.array(z.enum(REASON_CODES)),
    }),
  ),
  reason_labels_pt: z.record(z.string(), z.string()),
  notes_withheld: Count,
});
export type Published = z.infer<typeof PublishedSchema>;

export class ContractError extends Error {}

/**
 * Parse JSON text and refuse any number written with a fraction or an
 * exponent. `JSON.parse` alone would read `1.0` as the integer 1 and hide it.
 */
export function parseJsonIntegersOnly(text: string): unknown {
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "-" || (ch >= "0" && ch <= "9")) {
      let j = i;
      while (j < text.length && /[-+0-9.eE]/.test(text[j]!)) j++;
      const token = text.slice(i, j);
      if (/[.eE]/.test(token)) {
        throw new ContractError(`number "${token}" at offset ${i} is not an integer`);
      }
      i = j - 1;
    }
  }
  const value: unknown = JSON.parse(text);
  assertIntegersOnly(value);
  return value;
}

/** Throw if a parsed value holds anything but null, booleans, strings, safe integers, arrays and plain objects. */
export function assertIntegersOnly(value: unknown, path = "$"): void {
  if (value === null || typeof value === "boolean" || typeof value === "string") return;
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new ContractError(`${path}: ${value} is not a safe integer`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((v, i) => assertIntegersOnly(v, `${path}[${i}]`));
    return;
  }
  if (typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      assertIntegersOnly(v, `${path}.${k}`);
    }
    return;
  }
  throw new ContractError(`${path}: a ${typeof value} cannot be in a finding`);
}

/**
 * The id rule: "f-" plus the first 16 hex digits of the SHA-256 of the
 * canonical JSON of the object with the five keys "type", "subject",
 * "claim.template", "claim.params" and "data_through". The two dotted names
 * are literal keys, as pipeline/aguas/findings.py writes them.
 */
export function findingId(f: {
  type: string;
  subject: unknown;
  claim: { template: string; params: unknown };
  data_through: string;
}): string {
  const core = {
    type: f.type,
    subject: f.subject,
    "claim.template": f.claim.template,
    "claim.params": f.claim.params,
    data_through: f.data_through,
  };
  return "f-" + sha256Hex(canonical(core)).slice(0, 16);
}

function issuesToText(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".") || "$"}: ${i.message}`).join("; ");
}

/** Validate one finding. Throws ContractError with the path of the first problems. */
export function validateFinding(raw: unknown): Finding {
  assertIntegersOnly(raw);
  const parsed = FindingSchema.safeParse(raw);
  if (!parsed.success) {
    const id = typeof (raw as { id?: unknown })?.id === "string" ? (raw as { id: string }).id : "?";
    throw new ContractError(`finding ${id}: ${issuesToText(parsed.error)}`);
  }
  return parsed.data;
}

/** Read a findings file: an array, or an object with a `findings` array. */
export function parseFindingsFile(text: string): Finding[] {
  const value = parseJsonIntegersOnly(text);
  const list = Array.isArray(value) ? value : (value as { findings?: unknown })?.findings;
  if (!Array.isArray(list)) throw new ContractError("expected an array of findings, or {findings: [...]}");
  const findings = list.map(validateFinding);
  const seen = new Set<string>();
  for (const f of findings) {
    if (seen.has(f.id)) throw new ContractError(`finding id ${f.id} appears twice`);
    seen.add(f.id);
  }
  return findings;
}

export function validateVerdict(raw: unknown): Verdict {
  const parsed = VerdictSchema.safeParse(raw);
  if (!parsed.success) throw new ContractError(`verdict: ${issuesToText(parsed.error)}`);
  return parsed.data;
}

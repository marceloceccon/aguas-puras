import { describe, expect, it } from "vitest";
import { cleanFindings } from "../src/factory.ts";
import { canonical, PROMPT_HASH } from "../src/hash.ts";
import {
  ContractError,
  findingId,
  parseFindingsFile,
  parseJsonIntegersOnly,
  PublishedSchema,
  validateFinding,
  validateVerdict,
} from "../src/schema.ts";
import { makeVerdict } from "./helpers.ts";

const sound = () => structuredClone(cleanFindings("rate_change_point", 1, 7)[0]!);

describe("finding contract", () => {
  it("accepts the example of FINDINGS.md", () => {
    const example = {
      schema: 1,
      id: "f-3fa1c2d4e5b60718",
      type: "rate_change_between_periods",
      generated_at: "2026-12-26",
      data_through: "2026-12-21",
      synthetic: false,
      subject: {
        scope: "point",
        point_id: "03-praia-do-exemplo",
        label: "Ponto 03",
        beach: "Praia do Exemplo",
        listed: "main",
        location: "Em frente à rua das Flores",
        location_class: "praia",
      },
      claim: {
        template: "rate_change_between_periods.v1",
        params: { period_a: "2003–2010", a: { k: 131, n: 212 }, period_b: "2019–2026", b: { k: 77, n: 384 }, limit: 800, direction: "down" },
        text_pt: "No Ponto 03 (Praia do Exemplo), a parcela de coletas acima de 800 E. coli/100 mL foi de 62% (131 de 212) em 2003–2010 e de 20% (77 de 384) em 2019–2026.",
      },
      evidence: [{ name: "a", what: "samples above 800 in period A", k: 131, n: 212, rows: "point=03-praia-do-exemplo day=2003-01-01..2010-12-31" }],
      attacks: [
        { name: "ge_800_rule", question: "q", result: { a: { k: 135, n: 212 }, b: { k: 77, n: 384 } }, holds: true },
        { name: "era_split", question: "q", result: { era3_first_half: { k: 40, n: 180 }, era3_second_half: { k: 37, n: 204 } }, holds: false },
        { name: "day_clustered_interval", question: "q", result: { diff_bp: -4200, lo_bp: -5000, hi_bp: -3300 }, holds: true },
      ],
      tier: "T0",
      requires_human: false,
    };
    expect(validateFinding(example).claim.params.direction).toBe("down");
  });

  it("accepts every clean finding the factory makes", () => {
    expect(sound().schema).toBe(1);
  });

  it("rejects a float anywhere in a finding", () => {
    const f = sound() as any;
    f.claim.params.a.k = 131.5;
    expect(() => validateFinding(f)).toThrow(ContractError);
    const g = sound() as any;
    g.attacks[0].result.share = 0.62;
    expect(() => validateFinding(g)).toThrow(/not a safe integer/);
  });

  it("rejects 1.0 and 1e3 in the file text, which JSON.parse would hide", () => {
    expect(() => parseJsonIntegersOnly('{"k": 1.0}')).toThrow(/not an integer/);
    expect(() => parseJsonIntegersOnly('{"k": 1e3}')).toThrow(/not an integer/);
    expect(parseJsonIntegersOnly('{"k": -12, "s": "1.5 e 2e3 ficam em texto"}')).toEqual({ k: -12, s: "1.5 e 2e3 ficam em texto" });
  });

  it("rejects an unknown type, an unknown attack and an unknown field", () => {
    const a = sound() as any;
    a.type = "something_else";
    expect(() => validateFinding(a)).toThrow(ContractError);
    const b = sound() as any;
    b.attacks[0].name = "my_own_attack";
    expect(() => validateFinding(b)).toThrow(ContractError);
    const c = sound() as any;
    c.severity = "high";
    expect(() => validateFinding(c)).toThrow(ContractError);
  });

  it("rejects a finding that left a required attack behind", () => {
    const f = sound() as any;
    f.attacks = f.attacks.filter((x: any) => x.name !== "era_split");
    expect(() => validateFinding(f)).toThrow(/era_split/);
  });

  it("wants a reason when an attack could not be run", () => {
    const f = sound() as any;
    f.attacks[1].holds = null;
    expect(() => validateFinding(f)).toThrow(/says why/);
    f.attacks[1].note = "too few samples";
    expect(validateFinding(f).attacks[1]!.holds).toBeNull();
  });

  it("keeps point fields for points and nulls for the city", () => {
    const f = sound() as any;
    f.subject.beach = null;
    expect(() => validateFinding(f)).toThrow(/point-scope/);
    const city = structuredClone(cleanFindings("source_revision", 1, 7)[0]!) as any;
    city.subject.beach = "Praia do Exemplo";
    expect(() => validateFinding(city)).toThrow(/city-scope/);
  });

  it("reads a findings file as an array or as {findings}, and refuses a repeated id", () => {
    const two = cleanFindings("exceedance_run", 2, 3);
    expect(parseFindingsFile(JSON.stringify(two))).toHaveLength(2);
    expect(parseFindingsFile(JSON.stringify({ findings: two }))).toHaveLength(2);
    expect(() => parseFindingsFile(JSON.stringify([two[0], two[0]]))).toThrow(/twice/);
    expect(() => parseFindingsFile('{"nothing": 1}')).toThrow(ContractError);
  });
});

describe("ids and canonical JSON", () => {
  it("writes sorted keys, no whitespace, integers only", () => {
    expect(canonical({ b: 1, a: [true, null, "é"], c: { z: -3, y: "x" } })).toBe('{"a":[true,null,"é"],"b":1,"c":{"y":"x","z":-3}}');
    expect(() => canonical({ a: 0.5 })).toThrow(TypeError);
  });

  it("gives the same id whatever the key order, and ignores the sentence and the attacks", () => {
    const f = sound();
    const shuffled = JSON.parse(JSON.stringify(f, Object.keys(f).reverse().concat(Object.keys(f.subject), Object.keys(f.claim), Object.keys(f.claim.params), ["k", "n"])));
    expect(findingId(shuffled)).toBe(findingId(f));
    expect(findingId(f)).toBe(f.id);
    const reworded = { ...f, claim: { ...f.claim, text_pt: "outra frase" }, attacks: [] };
    expect(findingId(reworded)).toBe(f.id);
  });

  it("changes the id when the numbers, the subject or the data date change", () => {
    const f = sound();
    const p = f.claim.params as any;
    expect(findingId({ ...f, claim: { ...f.claim, params: { ...p, a: { k: p.a.k + 1, n: p.a.n } } } })).not.toBe(f.id);
    expect(findingId({ ...f, subject: { ...f.subject, listed: "complementar" } })).not.toBe(f.id);
    expect(findingId({ ...f, data_through: "2026-12-28" })).not.toBe(f.id);
  });

  it("has a prompt hash in the form every verdict carries", () => {
    expect(PROMPT_HASH).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
});

describe("verdict and published contract", () => {
  it("accepts a well-formed verdict and rejects an invented action or reason code", () => {
    const f = sound();
    expect(validateVerdict(makeVerdict(f, "supported", "publish")).action).toBe("publish");
    expect(() => validateVerdict({ ...makeVerdict(f, "supported", "publish"), action: "upgrade" })).toThrow(ContractError);
    expect(() => validateVerdict({ ...makeVerdict(f, "insufficient", "block"), reasons: [{ code: "i_made_this_up", note: "" }] })).toThrow(ContractError);
    expect(() => validateVerdict({ ...makeVerdict(f, "supported", "publish"), new_text_pt: "uma frase melhor" })).toThrow(ContractError);
  });

  it("does not let a hidden state into the list of findings that may be shown", () => {
    const f = sound();
    const base = {
      schema: 1,
      generated_at: "2026-12-26T19:00:00Z",
      reviewer: "stub",
      counts: { published: 0, downgraded: 0, blocked: 1, needs_human: 0, review_unavailable: 0 },
      withheld: [],
      reason_labels_pt: {},
      notes_withheld: 0,
    };
    const entry = { finding: f, state: "blocked", verdict: makeVerdict(f, "refuted", "block") };
    expect(PublishedSchema.safeParse({ ...base, findings: [entry] }).success).toBe(false);
    expect(PublishedSchema.safeParse({ ...base, findings: [{ ...entry, state: "downgraded" }] }).success).toBe(true);
  });
});

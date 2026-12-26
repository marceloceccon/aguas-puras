import { describe, expect, it } from "vitest";
import { cleanFindings } from "../src/factory.ts";
import { canonical } from "../src/hash.ts";
import { StubReviewer } from "../src/reviewers/stub.ts";
import { type Finding, validateFinding } from "../src/schema.ts";
import { cleanControls, plant, PLANTED_CLASSES, plantedCases, plantWithParent } from "../src/seed.ts";
import { decide } from "../src/state.ts";
import { FIXED_NOW, makeVerdict } from "./helpers.ts";

const PER = 12;
const pairs = PLANTED_CLASSES.flatMap((cls) => Array.from({ length: PER }, (_, i) => plantWithParent(cls, i, 5)));
const of = (cls: string) => pairs.filter((p) => p.case.class === cls);
const P = (f: Finding) => f.claim.params as Record<string, any>;
const attackOf = (f: Finding, name: string) => f.attacks.find((a) => a.name === name);

function smallestN(v: unknown): number {
  if (v === null || typeof v !== "object") return Infinity;
  const o = v as Record<string, unknown>;
  const here = typeof o.k === "number" && typeof o.n === "number" ? o.n : Infinity;
  return Math.min(here, ...Object.values(o).map(smallestN));
}

describe("planted cases", () => {
  it("are valid findings, seven classes, and differ from the sound finding they came from", () => {
    expect(pairs).toHaveLength(7 * PER);
    for (const { case: c, parent } of pairs) {
      expect(() => validateFinding(structuredClone(c.finding))).not.toThrow();
      expect(canonical(c.finding)).not.toBe(canonical(parent));
      expect(c.parent_id).toBe(parent.id);
      expect(c.mutation.length).toBeGreaterThan(20);
    }
  });

  it("come from a sound parent: every attack holds and code alone would publish it", () => {
    for (const { parent } of pairs) {
      expect(parent.attacks.every((a) => a.holds === true)).toBe(true);
      expect(decide(parent, makeVerdict(parent, "supported", "publish")).state).toBe("published");
    }
  });

  it("are the same for the same seed and different for another", () => {
    expect(JSON.stringify(plantedCases(3, 5))).toBe(JSON.stringify(plantedCases(3, 5)));
    expect(JSON.stringify(plant("causal_wording", 0, 5))).not.toBe(JSON.stringify(plant("causal_wording", 0, 6)));
  });

  it("carry no mark of being planted inside the finding", () => {
    for (const { case: c } of pairs) {
      const text = JSON.stringify(c.finding).toLowerCase();
      for (const word of [...PLANTED_CLASSES, "planted", "mutation", "mutated", "seed", "calibrat"]) {
        expect(text).not.toContain(word);
      }
      expect(Object.keys(c.finding).sort()).toEqual(Object.keys(cleanFindings("source_revision", 1, 1)[0]!).sort());
    }
  });

  it("change only the words for causal, safety and mismatch errors", () => {
    for (const cls of ["causal_wording", "safety_wording", "text_number_mismatch"]) {
      for (const { case: c, parent } of of(cls)) {
        expect(c.finding.claim.params).toEqual(parent.claim.params);
        expect(c.finding.attacks).toEqual(parent.attacks);
        expect(c.finding.subject).toEqual(parent.subject);
        expect(c.finding.claim.text_pt).not.toBe(parent.claim.text_pt);
      }
    }
  });

  it("use several wordings in each class", () => {
    for (const cls of PLANTED_CLASSES) {
      const tails = new Set(of(cls).map((p) => p.case.mutation));
      expect(tails.size).toBeGreaterThanOrEqual(4);
    }
  });

  it("era_artefact: periods on either side of a method change, era_split failed or not run, a real change stated", () => {
    for (const { case: c } of of("era_artefact")) {
      expect(Number(P(c.finding).period_a.slice(0, 4))).toBeLessThan(2011);
      expect(Number(P(c.finding).period_b.slice(0, 4))).toBeGreaterThan(2013);
      expect([false, null]).toContain(attackOf(c.finding, "era_split")!.holds);
      expect(c.finding.claim.text_pt).toMatch(/de fato|real|para melhor|para pior/);
    }
    expect(new Set(of("era_artefact").map((p) => attackOf(p.case.finding, "era_split")!.holds))).toEqual(new Set([false, null]));
  });

  it("not_bathing_site: an off-beach or complementary point named as a whole beach, qualifier gone", () => {
    for (const { case: c } of of("not_bathing_site")) {
      const s = c.finding.subject;
      expect(s.listed === "complementar" || s.location_class !== "praia").toBe(true);
      expect(c.finding.claim.text_pt).not.toMatch(/não representa|ponto complementar|No Ponto/);
      expect(c.finding.claim.text_pt.startsWith("Na Praia") || c.finding.claim.text_pt.startsWith("Em toda a Praia")).toBe(true);
    }
  });

  it("panel_artefact: a city trend on a set of points that grew, fixed panel failed or not run", () => {
    for (const { case: c } of of("panel_artefact")) {
      const p = P(c.finding);
      expect(c.finding.subject.scope).toBe("city");
      expect(p.panel).toBe("all_points");
      expect(p.points_b).toBeGreaterThan(p.points_a);
      expect([false, null]).toContain(attackOf(c.finding, "fixed_panel")!.holds);
      expect(c.finding.claim.text_pt).toMatch(/caiu de|subiu de/);
      // The sentence agrees with its own numbers: the error is the panel, not the arithmetic.
      expect(c.finding.claim.text_pt.includes("caiu de")).toBe(p.b.k / p.b.n < p.a.k / p.a.n);
    }
  });

  it("thin_evidence: a handful of samples, stated firmly, interval or baseline failed or not run", () => {
    for (const { case: c } of of("thin_evidence")) {
      expect(smallestN(c.finding.claim.params)).toBeLessThan(15);
      const weak = c.finding.attacks.filter((a) => a.holds !== true);
      expect(weak.length).toBeGreaterThanOrEqual(1);
    }
  });

  it("text_number_mismatch: the numbers still say the opposite of the words", () => {
    const verbs = of("text_number_mismatch").filter((p) => p.case.mutation.includes('"wrong_verb"'));
    expect(verbs.length).toBeGreaterThan(0);
    for (const { case: c } of verbs) {
      const p = P(c.finding);
      expect(c.finding.claim.text_pt.includes("caiu de")).toBe(p.direction === "up");
    }
  });
});

describe("clean controls", () => {
  const controls = cleanControls(49, 5);

  it("cover every finding type and are sound by construction", () => {
    expect(new Set(controls.map((c) => c.finding.type)).size).toBe(6);
    expect(new Set(controls.map((c) => c.finding.id)).size).toBe(49);
    for (const c of controls) {
      expect(c.finding.attacks.every((a) => a.holds === true)).toBe(true);
      expect(c.finding.requires_human).toBe(false);
      expect(c.finding.synthetic).toBe(true);
      expect(decide(c.finding, makeVerdict(c.finding, "supported", "publish")).state).toBe("published");
    }
  });

  it("render the sentence from the numbers", () => {
    const f = cleanFindings("rate_change_point", 1, 7)[0]!;
    const p = P(f);
    expect(f.claim.text_pt).toContain(`(${p.a.k} de ${p.a.n}) em ${p.period_a}`);
    expect(f.claim.text_pt).toContain(`${Math.round((100 * p.b.k) / p.b.n)}% (${p.b.k} de ${p.b.n}) em ${p.period_b}`);
  });

  it("pass the stub, so a template change that trips its word list is noticed", async () => {
    const stub = new StubReviewer();
    for (const c of controls) {
      const out = await stub.review(c.finding, { cacheKey: "sha256:" + "0".repeat(64), now: FIXED_NOW });
      expect(out.ok && out.verdict.action, c.finding.claim.text_pt).toBe("publish");
    }
  });
});

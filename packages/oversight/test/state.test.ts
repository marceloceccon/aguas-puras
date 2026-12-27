import { describe, expect, it } from "vitest";
import { cleanFindings } from "../src/factory.ts";
import { ACTIONS, type Action, PublishedSchema, VERDICTS } from "../src/schema.ts";
import { buildPublished, canMove, decide, isStricterOrEqual } from "../src/state.ts";
import { makeVerdict } from "./helpers.ts";

const sound = () => structuredClone(cleanFindings("rate_change_point", 1, 11)[0]!);
const withFailedAttack = () => {
  const f = sound();
  f.attacks[1]!.holds = false;
  return f;
};
const needingHuman = () => ({ ...sound(), requires_human: true });

describe("state machine", () => {
  it("moves forward only", () => {
    expect(canMove("computed", "awaiting_review")).toBe(true);
    expect(canMove("awaiting_review", "published")).toBe(true);
    expect(canMove("computed", "published")).toBe(false);
    expect(canMove("blocked", "published")).toBe(false);
    expect(canMove("downgraded", "published")).toBe(false);
    expect(canMove("review_unavailable", "awaiting_review")).toBe(true);
  });

  it("publishes a sound finding the reviewer supports", () => {
    const f = sound();
    expect(decide(f, makeVerdict(f, "supported", "publish")).state).toBe("published");
  });

  it("fails closed with no verdict, or with a verdict for another finding", () => {
    const f = sound();
    expect(decide(f, null).state).toBe("review_unavailable");
    expect(decide(f, undefined).state).toBe("review_unavailable");
    expect(decide(f, { ...makeVerdict(f, "supported", "publish"), finding_id: "f-0000000000000000" }).state).toBe("review_unavailable");
  });

  it("does not take a stub verdict as a review of a finding about real data", () => {
    const real = { ...sound(), synthetic: false };
    const stubSays = makeVerdict(real, "supported", "publish", { reviewer: "stub", model: "stub" });
    expect(decide(real, stubSays).state).toBe("review_unavailable");
    expect(decide(real, makeVerdict(real, "supported", "publish", { reviewer: "claude-fable-5-2" })).state).toBe("published");
    const synthetic = sound();
    expect(decide(synthetic, makeVerdict(synthetic, "supported", "publish", { reviewer: "stub", model: "stub" })).state).toBe("published");
    const published = buildPublished([{ finding: real, verdict: stubSays }], { reviewer: "stub", generatedAt: "x" });
    expect(published.counts.review_unavailable).toBe(1);
    expect(JSON.stringify(published)).not.toContain(real.claim.text_pt);
  });

  it("never publishes without the verdict 'supported'", () => {
    const f = sound();
    const insufficient = decide(f, makeVerdict(f, "insufficient", "publish"));
    expect(insufficient.state).toBe("downgraded");
    expect(insufficient.enforced.map((e) => e.rule)).toEqual(["publish_needs_supported"]);
    expect(decide(f, makeVerdict(f, "refuted", "publish")).state).toBe("blocked");
    expect(decide(f, makeVerdict(f, "refuted", "downgrade")).state).toBe("blocked");
  });

  it("forces a downgrade with reason attack_fails when an attack failed and the reviewer said publish", () => {
    const f = withFailedAttack();
    const d = decide(f, makeVerdict(f, "supported", "publish"));
    expect(d.state).toBe("downgraded");
    expect(d.effective!.action).toBe("downgrade");
    expect(d.effective!.reasons.map((r) => r.code)).toEqual(["attack_fails"]);
    expect(d.effective!.reasons[0]!.note).toMatch(/^Regra automática: .*era_split/);
  });

  it("never shows a requires_human finding on the reviewer's word alone", () => {
    const f = needingHuman();
    expect(decide(f, makeVerdict(f, "supported", "publish")).state).toBe("needs_human");
    expect(decide(f, makeVerdict(f, "insufficient", "downgrade")).state).toBe("needs_human");
    expect(decide(f, makeVerdict(f, "insufficient", "needs_human")).state).toBe("needs_human");
    expect(decide(f, makeVerdict(f, "refuted", "block")).state).toBe("blocked");
  });

  it("can only make the reviewer's action stricter, for every combination", () => {
    for (const finding of [sound(), withFailedAttack(), needingHuman()]) {
      for (const verdict of VERDICTS) {
        for (const action of ACTIONS) {
          const d = decide(finding, makeVerdict(finding, verdict, action));
          const final = d.effective!.action as Action;
          expect(isStricterOrEqual(final, action)).toBe(true);
          if (d.state === "published") expect([verdict, action]).toEqual(["supported", "publish"]);
        }
      }
    }
  });

  it("does not let the reviewer change the sentence or the tier", () => {
    const f = sound();
    const before = JSON.stringify(f);
    const d = decide(f, makeVerdict(f, "supported", "publish"));
    expect(JSON.stringify(f)).toBe(before);
    expect(d.effective).not.toHaveProperty("text_pt");
  });
});

describe("published.json", () => {
  const f1 = sound();
  const f2 = structuredClone(cleanFindings("exceedance_run", 1, 11)[0]!);
  const f3 = structuredClone(cleanFindings("status_disagrees", 1, 11)[0]!);
  const f4 = structuredClone(cleanFindings("source_revision", 1, 11)[0]!);
  const items = [
    { finding: f1, verdict: makeVerdict(f1, "supported", "publish") },
    { finding: f2, verdict: makeVerdict(f2, "insufficient", "downgrade", { cache_key: "sha256:" + "a".repeat(64), reasons: [{ code: "thin_evidence", note: "nota escrita pelo modelo" }] }) },
    { finding: f3, verdict: makeVerdict(f3, "refuted", "block", { reasons: [{ code: "safety_wording", note: "nota escrita pelo modelo" }] }) },
    { finding: f4, verdict: null },
  ];
  const published = buildPublished(items, { reviewer: "test", generatedAt: "2026-12-26T19:00:00Z" });

  it("matches its schema and counts every finding once", () => {
    expect(PublishedSchema.safeParse(published).success).toBe(true);
    expect(published.counts).toEqual({ published: 1, downgraded: 1, blocked: 1, needs_human: 0, review_unavailable: 1 });
  });

  it("carries no text of a blocked or unreviewed finding", () => {
    const text = JSON.stringify(published);
    expect(text).toContain(f1.claim.text_pt);
    expect(text).not.toContain(f3.claim.text_pt);
    expect(text).not.toContain(f4.claim.text_pt);
    expect(published.withheld.map((w) => [w.finding_id, w.state])).toEqual([
      [f3.id, "blocked"],
      [f4.id, "review_unavailable"],
    ]);
    expect(published.withheld[0]!.reason_codes).toEqual(["safety_wording"]);
  });

  it("withholds the model's notes until a person has read them, and keeps the code", () => {
    const shown = published.findings.find((e) => e.state === "downgraded")!;
    expect(shown.verdict.reasons).toEqual([{ code: "thin_evidence", note: "" }]);
    expect(published.notes_withheld).toBe(1);
    expect(JSON.stringify(published)).not.toContain("nota escrita pelo modelo");

    const read = buildPublished(items, { reviewer: "test", generatedAt: "x", notesRead: new Set(["sha256:" + "a".repeat(64)]) });
    expect(read.findings.find((e) => e.state === "downgraded")!.verdict.reasons[0]!.note).toBe("nota escrita pelo modelo");
    expect(read.notes_withheld).toBe(0);
  });
});

import { describe, expect, it } from "vitest";
import { cleanFindings } from "../src/factory.ts";
import { reviewRecords } from "../src/records.ts";
import { makeVerdict } from "./helpers.ts";

const two = () => cleanFindings("rate_change_point", 2, 11).map((f) => structuredClone(f));

function hasFloat(value: unknown): boolean {
  if (typeof value === "number") return !Number.isInteger(value);
  if (Array.isArray(value)) return value.some(hasFloat);
  if (value && typeof value === "object") return Object.values(value).some(hasFloat);
  return false;
}

describe("review records for the proof log", () => {
  it("writes one record per finding, sorted by id, with no floats and no free text", () => {
    const [a, b] = two() as [ReturnType<typeof two>[number], ReturnType<typeof two>[number]];
    const records = reviewRecords([
      { finding: b, verdict: makeVerdict(b, "insufficient", "downgrade", { reasons: [{ code: "thin_evidence", note: "texto livre do revisor" }] }) },
      { finding: a, verdict: makeVerdict(a, "supported", "publish") },
    ]);
    expect(records.map((r) => r.finding)).toEqual([a.id, b.id].sort());
    expect(records.some(hasFloat)).toBe(false);
    expect(JSON.stringify(records)).not.toContain("texto livre");
    const down = records.find((r) => r.finding === b.id)!;
    expect(down).toMatchObject({ type: "review", state: "downgraded", verdict: "insufficient", action: "downgrade", reasons: ["thin_evidence"], reviewer: "test" });
  });

  it("records the reviewer's own action next to the stricter state a rule imposed", () => {
    const [f] = two() as [ReturnType<typeof two>[number]];
    f.attacks[0]!.holds = false;
    const [record] = reviewRecords([{ finding: f, verdict: makeVerdict(f, "supported", "publish") }]);
    expect(record).toMatchObject({ state: "downgraded", action: "publish", reasons: ["attack_fails"] });
  });

  it("records a finding without a review as unavailable, with no reviewer fields", () => {
    const [f] = two() as [ReturnType<typeof two>[number]];
    const [record] = reviewRecords([{ finding: f, verdict: null }]);
    expect(record).toMatchObject({ state: "review_unavailable", verdict: null, action: null, reasons: [], reviewer: null, model: null, prompt: null, reviewed_at: null });
  });

  it("does not present a stub verdict on real data as a review", () => {
    const [f] = two() as [ReturnType<typeof two>[number]];
    f.synthetic = false;
    const [record] = reviewRecords([{ finding: f, verdict: makeVerdict(f, "supported", "publish", { reviewer: "stub", model: "stub" }) }]);
    expect(record).toMatchObject({ state: "review_unavailable", verdict: null, reviewer: null });
  });
});

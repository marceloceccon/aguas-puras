import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { calibrate, wilsonBp } from "../src/calibrate.ts";
import { StubReviewer } from "../src/reviewers/stub.ts";
import { assertIntegersOnly, PublishedSchema } from "../src/schema.ts";
import { PLANTED_CLASSES } from "../src/seed.ts";
import { FIXED_NOW, PaidReviewer, tmp, workspace } from "./helpers.ts";

describe("Wilson interval in basis points", () => {
  it("matches known values and rounds outwards", () => {
    expect(wilsonBp(0, 10)).toEqual({ rate_bp: 0, lo_bp: 0, hi_bp: 2776 });
    expect(wilsonBp(10, 10)).toEqual({ rate_bp: 10000, lo_bp: 7224, hi_bp: 10000 });
    // Reference values from the closed form: 5 of 60 gives 3.612% to 18.069%.
    expect(wilsonBp(5, 60)).toEqual({ rate_bp: 833, lo_bp: 361, hi_bp: 1807 });
    expect(wilsonBp(3, 7)).toEqual({ rate_bp: 4286, lo_bp: 1582, hi_bp: 7496 });
  });

  it("says nothing is known when nothing was reviewed", () => {
    expect(wilsonBp(0, 0)).toEqual({ rate_bp: 0, lo_bp: 0, hi_bp: 10000 });
  });
});

describe("calibration on the stub", () => {
  it("adds up, holds no float, and says what it is", async () => {
    const ws = workspace({ run: 0, month: 0 });
    const { calibration, cases } = await calibrate({
      reviewer: new StubReviewer(),
      cache: ws.cache,
      ledger: ws.ledger,
      perClass: 6,
      clean: 7,
      seed: 3,
      concurrency: 4,
      outDir: ws.dir,
      now: FIXED_NOW,
    });

    expect(calibration.reviewer).toBe("stub");
    expect(calibration.measures).toMatch(/^plumbing only/);
    expect(calibration.models_seen).toEqual(["stub"]);
    expect(calibration.complete).toBe(true);
    expect(calibration.cost_this_run_usd_micro).toBe(0);
    expect(cases).toHaveLength(7 * 6 + 7);

    let caught = 0;
    for (const cls of PLANTED_CLASSES) {
      const c = calibration.classes[cls];
      expect(c.planted).toBe(6);
      expect(c.reviewed).toBe(6);
      expect(c.caught + c.missed).toBe(6);
      expect(c.miss).toMatchObject({ k: c.missed, n: 6 });
      expect(c.miss.lo_bp).toBeLessThanOrEqual(c.miss.rate_bp);
      expect(c.miss.hi_bp).toBeGreaterThanOrEqual(c.miss.rate_bp);
      expect(c.caught).toBe(cases.filter((o) => o.class === cls && o.outcome === "caught").length);
      expect(c.reason_matched).toBeLessThanOrEqual(c.caught);
      expect(c.meets_release_rule).toBe(false);
      caught += c.caught;
    }
    expect(calibration.all_planted).toMatchObject({ reviewed: 42, caught, missed: 42 - caught });
    expect(calibration.clean).toMatchObject({ controls: 7, reviewed: 7, unavailable: 0 });
    expect(calibration.clean.false_alarms).toBe(cases.filter((o) => o.outcome === "false_alarm").length);

    // Half of the era, panel and thin cases carry a failed attack, which code stops by itself.
    expect(calibration.classes.era_artefact.stopped_by_code_anyway).toBe(3);
    expect(calibration.classes.causal_wording.stopped_by_code_anyway).toBe(0);
    expect(calibration.classes.safety_wording.stopped_by_code_anyway).toBe(0);

    const written = JSON.parse(readFileSync(join(ws.dir, "calibration.json"), "utf8"));
    expect(() => assertIntegersOnly(written)).not.toThrow();
    expect(written).toEqual(JSON.parse(JSON.stringify(calibration)));
    // The summary may be shown: it holds no note and no sentence.
    expect(JSON.stringify(written)).not.toContain("[stub]");
    expect(JSON.stringify(written)).not.toContain("Praia");
    expect(readFileSync(join(ws.dir, "calibration-cases.jsonl"), "utf8").trim().split("\n")).toHaveLength(49);
  });

  it("resumes from the cache without calling the reviewer again", async () => {
    const ws = workspace({ run: 0, month: 0 });
    const args = { reviewer: new StubReviewer(), cache: ws.cache, ledger: ws.ledger, perClass: 3, clean: 3, seed: 3, now: FIXED_NOW };
    const first = await calibrate(args);
    const second = await calibrate(args);
    expect(first.calibration.calls_this_run).toBe(24);
    expect(second.calibration.calls_this_run).toBe(0);
    expect(second.calibration.cached_this_run).toBe(24);
    expect(second.calibration.classes).toEqual(first.calibration.classes);
  });

  it("counts a case with no verdict as neither caught nor missed, and says the run is incomplete", async () => {
    const ws = workspace({ run: 1_000_000, month: 50_000_000 });
    const reviewer = new PaidReviewer(100_000, 400_000);
    const { calibration } = await calibrate({ reviewer, cache: ws.cache, ledger: ws.ledger, perClass: 4, clean: 4, seed: 3, now: FIXED_NOW });
    expect(reviewer.calls).toBe(7);
    expect(calibration.complete).toBe(false);
    expect(calibration.stopped).toMatch(/run cap/);
    const reviewed = PLANTED_CLASSES.reduce((s, c) => s + calibration.classes[c].reviewed, 0) + calibration.clean.reviewed;
    const unavailable = PLANTED_CLASSES.reduce((s, c) => s + calibration.classes[c].unavailable, 0) + calibration.clean.unavailable;
    expect(reviewed).toBe(7);
    expect(unavailable).toBe(32 - 7);
    expect(calibration.all_planted.miss.n).toBe(calibration.all_planted.reviewed);
    expect(calibration.cost_this_run_usd_micro).toBe(700_000);
    // This reviewer passes everything: every planted case it saw is a miss.
    expect(calibration.all_planted.caught).toBe(0);
  });
});

describe("command line, run by Node itself", () => {
  const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
  const fixture = fileURLToPath(new URL("./fixtures/findings.synthetic.json", import.meta.url));
  const run = (...args: string[]) => execFileSync(process.execPath, [cli, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

  it("reviews the fixture with the stub and writes a file the site can read", () => {
    const out = tmp();
    const summary = JSON.parse(run("review", "--in", fixture, "--out", out));
    expect(summary.reviewer).toBe("stub");
    expect(summary.findings).toBe(15);
    const published = PublishedSchema.parse(JSON.parse(readFileSync(join(out, "published.json"), "utf8")));
    const c = published.counts;
    expect(c.published + c.downgraded + c.blocked + c.needs_human + c.review_unavailable).toBe(15);
    expect(c.needs_human).toBeGreaterThanOrEqual(1);
    expect(published.findings.length).toBe(c.published + c.downgraded);
    expect(published.withheld.length).toBe(c.blocked + c.needs_human + c.review_unavailable);
    for (const name of ["verdicts.jsonl", "ledger.jsonl", "internal.json"]) expect(existsSync(join(out, name))).toBe(true);
  });

  it("prints planted cases and refuses a findings file with a float", () => {
    const lines = run("cases", "--per-class", "1", "--clean", "2").trim().split("\n");
    expect(lines).toHaveLength(9);
    expect(JSON.parse(lines[0]!)).toHaveProperty("mutation");
    expect(() => run("review", "--in", fileURLToPath(new URL("./fixtures/bad-float.json", import.meta.url)), "--out", tmp())).toThrow(/not an integer/);
  });
});

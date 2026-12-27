import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cacheKey, VerdictCache } from "../src/cache.ts";
import { cleanFindings } from "../src/factory.ts";
import { PROMPT_HASH } from "../src/hash.ts";
import { Ledger } from "../src/ledger.ts";
import { costMicro, costOfResponse, microToUsdText, worstCaseMicro } from "../src/pricing.ts";
import { reviewFindings } from "../src/review.ts";
import { StubReviewer } from "../src/reviewers/stub.ts";
import { buildPublished } from "../src/state.ts";
import { FIXED_NOW, PaidReviewer, workspace } from "./helpers.ts";

const findings = (n: number) => cleanFindings("rate_change_point", n, 21);

describe("pricing", () => {
  it("prices claude-fable-5-2 at US$8 and US$40 per million tokens, cache reads at US$0.20", () => {
    expect(costMicro("claude-fable-5-2", { input_tokens: 1_000_000 })).toBe(8_000_000);
    expect(costMicro("claude-fable-5-2", { output_tokens: 1_000_000 })).toBe(40_000_000);
    expect(costMicro("claude-fable-5-2", { cache_read_input_tokens: 1_000_000 })).toBe(200_000);
    expect(costMicro("claude-fable-5-2", { input_tokens: 3000, output_tokens: 2500 })).toBe(24_000 + 100_000);
  });

  it("rounds up to a whole micro-dollar and prices an unknown model at the dearest row", () => {
    expect(costMicro("claude-fable-5-2", { cache_read_input_tokens: 1 })).toBe(1);
    expect(costMicro("some-future-model", { input_tokens: 1000, output_tokens: 1000 })).toBe(10_000 + 50_000);
  });

  it("prices each attempt at its own model when a refusal fell back", () => {
    const usage = {
      input_tokens: 1000,
      output_tokens: 500,
      iterations: [
        { type: "message", model: "claude-fable-5-2", input_tokens: 1000, output_tokens: 200 },
        { type: "fallback_message", model: "claude-opus-4-8", input_tokens: 1000, output_tokens: 500 },
      ],
    };
    const attempts = 8000 + 8000 + (5000 + 12_500);
    expect(costOfResponse("claude-opus-4-8", usage)).toBe(attempts);
  });

  it("states a worst case that covers a full reply on the dearest fallback, twice", () => {
    const worst = worstCaseMicro({ model: "claude-fable-5-2", requestBytes: 8000, maxTokens: 12000, fallbacks: true });
    expect(worst).toBe(2 * ((8000 + 2000) * 10 + 12000 * 50));
    expect(worstCaseMicro({ model: "claude-fable-5-2", requestBytes: 8000, maxTokens: 12000, fallbacks: false })).toBe((8000 + 2000) * 8 + 12000 * 40);
    expect(microToUsdText(1_420_000)).toBe("US$1.4200");
  });
});

describe("ledger", () => {
  it("checks the cap before the call and stops the run, leaving the rest unreviewed", async () => {
    const { cache, ledger, dir } = workspace({ run: 1_000_000, month: 50_000_000 });
    const reviewer = new PaidReviewer(100_000, 400_000);
    const run = await reviewFindings(findings(6), { reviewer, cache, ledger, now: FIXED_NOW });
    // Cap 1.00, worst case 0.40, actual 0.10: a call may start while spent + 0.40 <= 1.00,
    // which leaves room for seven. Six findings are all reviewed.
    expect(reviewer.calls).toBe(6);
    expect(run.stopped).toBeNull();

    const tight = workspace({ run: 450_000, month: 50_000_000 });
    const second = new PaidReviewer(100_000, 400_000);
    const stoppedRun = await reviewFindings(findings(6), { reviewer: second, cache: tight.cache, ledger: tight.ledger, now: FIXED_NOW });
    expect(second.calls).toBe(1);
    expect(stoppedRun.stopped).toMatch(/run cap/);
    expect(stoppedRun.results.filter((r) => r.verdict === null)).toHaveLength(5);
    expect(stoppedRun.results[1]!.unavailable!.reason).toBe("cap");
    expect(tight.ledger.runSpentMicro()).toBeLessThanOrEqual(450_000);

    const published = buildPublished(stoppedRun.results, { reviewer: second.id, generatedAt: "x" });
    expect(published.counts).toMatchObject({ published: 1, review_unavailable: 5 });
    expect(published.findings).toHaveLength(1);
    expect(readFileSync(`${dir}/ledger.jsonl`, "utf8").trim().split("\n")).toHaveLength(6);
  });

  it("waits for a call in flight instead of stopping at a cap that only its reservation fills", async () => {
    // Cap 0.60, worst case 0.40, actual 0.05, two calls side by side. The second call cannot be reserved
    // while the first is in flight (0.40 + 0.40 > 0.60), but it fits as soon as the first settles at 0.05.
    // The first real run met this: a cap that covered the real cost several times over still refused calls.
    const { cache, ledger } = workspace({ run: 600_000, month: 50_000_000 });
    const reviewer = new PaidReviewer(50_000, 400_000);
    const run = await reviewFindings(findings(5), { reviewer, cache, ledger, concurrency: 2, now: FIXED_NOW });
    expect(reviewer.calls).toBe(5);
    expect(run.stopped).toBeNull();
    expect(run.results.every((r) => r.verdict !== null)).toBe(true);
    expect(ledger.runSpentMicro()).toBe(250_000);

    // One more finding does not fit: 0.25 spent plus a worst case of 0.40 passes the cap with nothing in flight.
    const again = workspace({ run: 600_000, month: 50_000_000 });
    const second = new PaidReviewer(50_000, 400_000);
    const stoppedRun = await reviewFindings(findings(7), { reviewer: second, cache: again.cache, ledger: again.ledger, concurrency: 2, now: FIXED_NOW });
    expect(second.calls).toBe(5);
    expect(stoppedRun.stopped).toMatch(/run cap/);
    expect(stoppedRun.results.filter((r) => r.verdict === null)).toHaveLength(2);
    expect(again.ledger.runSpentMicro()).toBeLessThanOrEqual(600_000);
  });

  it("never lets calls in flight overshoot together", async () => {
    const { cache, ledger } = workspace({ run: 1_000_000, month: 50_000_000 });
    const reviewer = new PaidReviewer(390_000, 400_000);
    await reviewFindings(findings(8), { reviewer, cache, ledger, concurrency: 8, now: FIXED_NOW });
    expect(ledger.runSpentMicro()).toBeLessThanOrEqual(1_000_000);
    expect(reviewer.calls).toBe(2);
  });

  it("holds a monthly cap across runs and starts again the next month", async () => {
    const first = workspace({ run: 10_000_000, month: 450_000 });
    await reviewFindings(findings(1), { reviewer: new PaidReviewer(100_000, 400_000), cache: first.cache, ledger: first.ledger, now: FIXED_NOW });

    const sameMonth = new Ledger(first.ledger.path, { run: "run-2", runCapMicro: 10_000_000, monthCapMicro: 450_000, now: FIXED_NOW });
    expect(sameMonth.monthSpentMicro()).toBe(100_000);
    expect(sameMonth.runSpentMicro()).toBe(0);
    expect(sameMonth.reserve(400_000)).toMatchObject({ ok: false, cap: "month" });

    const january = () => new Date("2027-01-02T00:00:00Z");
    const nextMonth = new Ledger(first.ledger.path, { run: "run-3", runCapMicro: 10_000_000, monthCapMicro: 450_000, now: january });
    expect(nextMonth.monthSpentMicro()).toBe(0);
    expect(nextMonth.reserve(400_000).ok).toBe(true);
  });

  it("counts the whole reservation for a call that failed without reporting usage", async () => {
    const { cache, ledger } = workspace({ run: 1_000_000, month: 50_000_000 });
    const reviewer = new PaidReviewer(100_000, 400_000);
    reviewer.failWith = { ok: false, reason: "timeout", detail: "timed out", call: null, fatal: false };
    const run = await reviewFindings(findings(6), { reviewer, cache, ledger, now: FIXED_NOW });
    // Each failure holds 0.40 against the cap: two fit under 1.00, the third does not.
    expect(reviewer.calls).toBe(2);
    expect(ledger.runSpentMicro()).toBe(0);
    expect(ledger.runUnmeasuredCalls()).toBe(2);
    expect(run.results.every((r) => r.verdict === null)).toBe(true);
  });

  it("stops at once on a failure that would repeat", async () => {
    const { cache, ledger } = workspace({ run: 50_000_000, month: 50_000_000 });
    const reviewer = new PaidReviewer();
    reviewer.failWith = { ok: false, reason: "api_error", detail: "AuthenticationError (HTTP 401)", call: null, fatal: true };
    const run = await reviewFindings(findings(5), { reviewer, cache, ledger, now: FIXED_NOW });
    expect(reviewer.calls).toBe(1);
    expect(run.stopped).toMatch(/would repeat/);
    expect(buildPublished(run.results, { reviewer: reviewer.id, generatedAt: "x" }).counts.review_unavailable).toBe(5);
  });
});

describe("cache", () => {
  it("does not pay twice for the same question", async () => {
    const first = workspace({ run: 50_000_000, month: 50_000_000 });
    const reviewer = new PaidReviewer();
    const list = findings(3);
    await reviewFindings(list, { reviewer, cache: first.cache, ledger: first.ledger, now: FIXED_NOW });
    expect(reviewer.calls).toBe(3);

    const reopened = new VerdictCache(first.cache.path);
    expect(reopened.size).toBe(3);
    const again = await reviewFindings(list, { reviewer, cache: reopened, ledger: first.ledger, now: FIXED_NOW });
    expect(reviewer.calls).toBe(3);
    expect(again.cached).toBe(3);
    expect(again.results.every((r) => r.cached && r.verdict)).toBe(true);
  });

  it("asks again when the finding, the prompt, the reviewer or the effort changes", () => {
    const [f, g] = findings(2);
    const key = cacheKey(f!, PROMPT_HASH, "claude-fable-5-2", "high");
    expect(key).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(cacheKey(f!, PROMPT_HASH, "claude-fable-5-2", "high")).toBe(key);
    expect(cacheKey(g!, PROMPT_HASH, "claude-fable-5-2", "high")).not.toBe(key);
    expect(cacheKey(f!, "sha256:" + "1".repeat(64), "claude-fable-5-2", "high")).not.toBe(key);
    expect(cacheKey(f!, PROMPT_HASH, "claude-opus-5-6", "high")).not.toBe(key);
    expect(cacheKey(f!, PROMPT_HASH, "claude-fable-5-2", "xhigh")).not.toBe(key);
    const reworded = { ...f!, claim: { ...f!.claim, text_pt: f!.claim.text_pt + " Mais uma frase." } };
    expect(cacheKey(reworded, PROMPT_HASH, "claude-fable-5-2", "high")).not.toBe(key);
  });

  it("does not keep a failed review, so the next run tries again", async () => {
    const { cache, ledger } = workspace({ run: 50_000_000, month: 50_000_000 });
    const reviewer = new PaidReviewer();
    reviewer.failWith = { ok: false, reason: "refusal", detail: "declined", call: null, fatal: false };
    await reviewFindings(findings(1), { reviewer, cache, ledger, now: FIXED_NOW });
    expect(cache.size).toBe(0);
  });
});

describe("stub reviewer", () => {
  it("labels itself as a stub in every verdict and costs nothing", async () => {
    const { cache, ledger } = workspace({ run: 0, month: 0 });
    const run = await reviewFindings(findings(2), { reviewer: new StubReviewer(), cache, ledger, now: FIXED_NOW });
    for (const r of run.results) {
      expect(r.verdict).toMatchObject({ reviewer: "stub", model: "stub", cost_usd_micro: 0, reviewed_at: "2026-12-26T19:00:00Z" });
    }
    expect(ledger.runSpentMicro()).toBe(0);
  });
});

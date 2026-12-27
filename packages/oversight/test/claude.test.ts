import Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { cleanFindings } from "../src/factory.ts";
import { PROMPT_HASH } from "../src/hash.ts";
import { REVIEWER_SYSTEM_PROMPT, REVIEWER_USER_PREFIX } from "../src/prompt.ts";
import { reviewFindings } from "../src/review.ts";
import { ClaudeReviewer, type ReviewClient, type ReviewMessage } from "../src/reviewers/claude.ts";
import { validateVerdict } from "../src/schema.ts";
import { buildPublished } from "../src/state.ts";
import { FIXED_NOW, workspace } from "./helpers.ts";

const finding = cleanFindings("rate_change_point", 1, 31)[0]!;
const ctx = { cacheKey: "sha256:" + "c".repeat(64), now: FIXED_NOW };

function fake(reply: () => ReviewMessage | Promise<ReviewMessage>) {
  const seen: { body: any; options: any }[] = [];
  const client: ReviewClient = {
    beta: {
      messages: {
        stream(body, options) {
          seen.push({ body, options });
          return { finalMessage: async () => reply() };
        },
      },
    },
  };
  return { client, seen };
}

const answer = (over: Partial<ReviewMessage> = {}): ReviewMessage => ({
  model: "claude-fable-5-2",
  stop_reason: "end_turn",
  parsed_output: { verdict: "insufficient", action: "downgrade", reasons: [{ code: "thin_evidence", note: "Poucas coletas." }] },
  usage: { input_tokens: 3000, output_tokens: 2500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  ...over,
});

describe("request sent to the model", () => {
  it("has the model, the frozen prompt, the finding, the effort, a structured output and the refusal fallback", async () => {
    const { client, seen } = fake(() => answer());
    await new ClaudeReviewer({ client }).review(finding, ctx);
    const { body, options } = seen[0]!;
    expect(body.model).toBe("claude-fable-5-2");
    expect(body.system).toBe(REVIEWER_SYSTEM_PROMPT);
    expect(body.messages).toHaveLength(1);
    expect(body.messages[0].role).toBe("user");
    expect(body.messages[0].content.startsWith(REVIEWER_USER_PREFIX)).toBe(true);
    expect(JSON.parse(body.messages[0].content.slice(REVIEWER_USER_PREFIX.length))).toEqual(finding);
    expect(body.output_config.effort).toBe("high");
    expect(body.output_config.format.type).toBe("json_schema");
    expect(body.betas).toEqual(["server-side-fallback-2026-07-01"]);
    expect(body.fallbacks).toBe("default");
    expect(body.max_tokens).toBe(12000);
    expect(options.timeout).toBeGreaterThanOrEqual(10 * 60 * 1000);
  });

  it("sets no thinking, no sampling, no tools, no forced tool choice and no prefilled answer", async () => {
    const { client, seen } = fake(() => answer());
    await new ClaudeReviewer({ client, effort: "xhigh", maxTokens: 8000 }).review(finding, ctx);
    const body = seen[0]!.body;
    for (const key of ["thinking", "temperature", "top_p", "top_k", "tools", "tool_choice", "stop_sequences"]) {
      expect(body).not.toHaveProperty(key);
    }
    expect(body.messages.some((m: any) => m.role === "assistant")).toBe(false);
    expect(body.output_config.effort).toBe("xhigh");
    expect(body.max_tokens).toBe(8000);
  });

  it("can be sent without the fallback", async () => {
    const { client, seen } = fake(() => answer());
    await new ClaudeReviewer({ client, fallbacks: false }).review(finding, ctx);
    expect(seen[0]!.body).not.toHaveProperty("fallbacks");
    expect(seen[0]!.body).not.toHaveProperty("betas");
  });
});

describe("reply from the model", () => {
  it("becomes a verdict with the answering model, the usage and the cost", async () => {
    const { client } = fake(() => answer());
    const reviewer = new ClaudeReviewer({ client });
    const out = await reviewer.review(finding, ctx);
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(validateVerdict(out.verdict)).toMatchObject({
      finding_id: finding.id,
      verdict: "insufficient",
      action: "downgrade",
      reviewer: "claude-fable-5-2",
      model: "claude-fable-5-2",
      prompt_hash: PROMPT_HASH,
      cache_key: ctx.cacheKey,
      usage: { input_tokens: 3000, output_tokens: 2500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
      cost_usd_micro: 3000 * 8 + 2500 * 40,
      reviewed_at: "2026-12-26T19:00:00Z",
    });
    expect(out.verdict.cost_usd_micro).toBeLessThanOrEqual(reviewer.worstCaseMicro(finding));
  });

  it("records the model that answered when a refusal fell back to another one", async () => {
    const { client } = fake(() =>
      answer({
        model: "claude-opus-4-8",
        usage: {
          input_tokens: 3000,
          output_tokens: 900,
          iterations: [
            { type: "message", model: "claude-fable-5-2", input_tokens: 3000, output_tokens: 100 },
            { type: "fallback_message", model: "claude-opus-4-8", input_tokens: 3000, output_tokens: 900 },
          ],
        },
      }),
    );
    const out = await new ClaudeReviewer({ client }).review(finding, ctx);
    expect(out.ok && out.verdict.model).toBe("claude-opus-4-8");
    expect(out.ok && out.verdict.reviewer).toBe("claude-fable-5-2");
    expect(out.call!.cost_usd_micro).toBe(3000 * 8 + 100 * 40 + 3000 * 5 + 900 * 25);
  });

  it("treats a refusal as no review, and still records what it cost", async () => {
    const { client } = fake(() => answer({ stop_reason: "refusal", stop_details: { type: "refusal", category: "bio" }, parsed_output: null }));
    const out = await new ClaudeReviewer({ client }).review(finding, ctx);
    expect(out).toMatchObject({ ok: false, reason: "refusal", fatal: false });
    expect(!out.ok && out.detail).toMatch(/bio/);
    expect(out.call!.cost_usd_micro).toBeGreaterThan(0);
  });

  it("treats a cut-off reply as no review even when the text parses", async () => {
    const { client } = fake(() => answer({ stop_reason: "max_tokens" }));
    const out = await new ClaudeReviewer({ client }).review(finding, ctx);
    expect(out).toMatchObject({ ok: false, reason: "max_tokens", fatal: false });
  });

  it("treats a schema failure, an odd stop reason and a malformed answer as no review", async () => {
    const run = async (over: Partial<ReviewMessage>) => new ClaudeReviewer({ client: fake(() => answer(over)).client }).review(finding, ctx);
    expect(await run({ stop_reason: "schema_enforcement_failed" })).toMatchObject({ ok: false, reason: "schema" });
    expect(await run({ stop_reason: "pause_turn" })).toMatchObject({ ok: false, reason: "stop" });
    expect(await run({ parsed_output: null })).toMatchObject({ ok: false, reason: "schema" });
    expect(await run({ parsed_output: { verdict: "supported", action: "upgrade", reasons: [] } })).toMatchObject({ ok: false, reason: "schema" });
    expect(await run({ parsed_output: { verdict: "supported", action: "publish" } })).toMatchObject({ ok: false, reason: "schema" });
  });
});

describe("errors thrown by the SDK", () => {
  const failing = (error: unknown) =>
    new ClaudeReviewer({
      client: fake(() => {
        throw error;
      }).client,
    }).review(finding, ctx);
  const apiError = (status: number) => Anthropic.APIError.generate(status, { type: "error", error: { type: "x", message: "m" } }, "m", new Headers());

  it("stops the run on a failure that would repeat: bad key, no permission, bad request, unknown model", async () => {
    for (const status of [400, 401, 403, 404]) {
      const out = await failing(apiError(status));
      expect(out).toMatchObject({ ok: false, reason: "api_error", fatal: true, call: null });
    }
    expect(apiError(401)).toBeInstanceOf(Anthropic.AuthenticationError);
  });

  it("carries on after a passing failure: rate limit, overload, server error, dropped connection, timeout", async () => {
    for (const status of [429, 500, 529]) {
      expect(await failing(apiError(status))).toMatchObject({ ok: false, reason: "api_error", fatal: false });
    }
    expect(await failing(new Anthropic.APIConnectionError({ message: "socket hang up" }))).toMatchObject({ ok: false, reason: "api_error", fatal: false });
    expect(await failing(new Anthropic.APIConnectionTimeoutError())).toMatchObject({ ok: false, reason: "timeout", fatal: false });
  });

  it("treats the SDK failing to parse the output as no review, and anything else as an error", async () => {
    expect(await failing(new Anthropic.AnthropicError("Failed to parse structured output: SyntaxError"))).toMatchObject({ ok: false, reason: "schema", fatal: false });
    expect(await failing(new Error("boom"))).toMatchObject({ ok: false, reason: "api_error", fatal: false });
  });

  it("fails closed through the whole path: no verdict, nothing shown, nothing cached", async () => {
    const { cache, ledger } = workspace({ run: 50_000_000, month: 50_000_000 });
    const reviewer = new ClaudeReviewer({ client: fake(() => answer({ stop_reason: "refusal", parsed_output: null })).client });
    const run = await reviewFindings([finding], { reviewer, cache, ledger, now: FIXED_NOW });
    const published = buildPublished(run.results, { reviewer: reviewer.id, generatedAt: "x" });
    expect(published.counts.review_unavailable).toBe(1);
    expect(published.findings).toHaveLength(0);
    expect(cache.size).toBe(0);
    expect(ledger.runSpentMicro()).toBe(3000 * 8 + 2500 * 40);
  });
});

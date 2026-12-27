// The real reviewer: one request per finding to a Claude model through the
// official SDK, answered through a structured output.
//
// What the request deliberately does not contain: a `thinking` setting (the
// model's thinking is always on and its depth is set by `effort`), sampling
// parameters, tools, a forced tool choice, or a prefilled answer.
//
// Fail closed: any outcome other than a complete, schema-valid answer is
// "review unavailable". Nothing is guessed from a partial reply.

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { PROMPT_HASH } from "../hash.ts";
import { costOfResponse, type IterationUsage, worstCaseMicro } from "../pricing.ts";
import { REVIEWER_SYSTEM_PROMPT, REVIEWER_USER_PREFIX } from "../prompt.ts";
import { type Finding, ReviewerOutputSchema, type Verdict, type VerdictUsage } from "../schema.ts";
import { type CallRecord, isoSeconds, type ReviewContext, type ReviewOutcome, type Reviewer } from "./types.ts";

export const DEFAULT_MODEL = "claude-fable-5-2";
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";
export const EFFORTS = ["low", "medium", "high", "xhigh", "max"] as const;
export type Effort = (typeof EFFORTS)[number];

type StreamParams = Parameters<Anthropic["beta"]["messages"]["stream"]>[0];

/** The part of a response this module reads. The SDK's parsed message satisfies it. */
export interface ReviewMessage {
  model: string;
  stop_reason: string | null;
  stop_details?: unknown;
  parsed_output?: unknown;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens?: number | null;
    cache_creation_input_tokens?: number | null;
    cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
    iterations?: IterationUsage[] | null;
  };
}

/** The part of the SDK client this module calls, so a test can pass a fake. */
export interface ReviewClient {
  beta: {
    messages: {
      stream(body: StreamParams, options?: { timeout?: number }): { finalMessage(): Promise<ReviewMessage> };
    };
  };
}

export interface ClaudeReviewerOptions {
  /** Defaults to `new Anthropic()`, which reads ANTHROPIC_API_KEY from the environment. */
  client?: ReviewClient;
  model?: string;
  effort?: Effort;
  maxTokens?: number;
  /** Re-run a request the model declines on the server's default fallback model. On by default. */
  fallbacks?: boolean;
  timeoutMs?: number;
}

/** The text sent as the user turn: the fixed prefix and the finding as JSON. */
export function userMessageFor(finding: Finding): string {
  return REVIEWER_USER_PREFIX + JSON.stringify(finding, null, 1);
}

export function buildRequest(
  finding: Finding,
  opts: { model: string; effort: Effort; maxTokens: number; fallbacks: boolean },
): StreamParams {
  return {
    model: opts.model,
    max_tokens: opts.maxTokens,
    ...(opts.fallbacks ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
    system: REVIEWER_SYSTEM_PROMPT,
    messages: [{ role: "user", content: userMessageFor(finding) }],
    output_config: {
      effort: opts.effort,
      format: betaZodOutputFormat(ReviewerOutputSchema),
    },
  };
}

function pickUsage(u: ReviewMessage["usage"]): VerdictUsage {
  return {
    input_tokens: u.input_tokens ?? 0,
    output_tokens: u.output_tokens ?? 0,
    cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
    cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
  };
}

function refusalCategory(details: unknown): string {
  const category = (details as { category?: unknown } | null | undefined)?.category;
  return typeof category === "string" ? category : "unspecified";
}

export class ClaudeReviewer implements Reviewer {
  readonly id: string;
  readonly effort: Effort;
  readonly maxTokens: number;
  readonly fallbacks: boolean;
  readonly timeoutMs: number;
  private client: ReviewClient | undefined;

  constructor(options: ClaudeReviewerOptions = {}) {
    this.client = options.client;
    this.id = options.model ?? DEFAULT_MODEL;
    this.effort = options.effort ?? "high";
    this.maxTokens = options.maxTokens ?? 12000;
    this.fallbacks = options.fallbacks ?? true;
    this.timeoutMs = options.timeoutMs ?? 15 * 60 * 1000;
  }

  private sdk(): ReviewClient {
    // Built on first use so that constructing a reviewer never needs a key.
    this.client ??= new Anthropic();
    return this.client;
  }

  worstCaseMicro(finding: Finding): number {
    const requestBytes = Buffer.byteLength(REVIEWER_SYSTEM_PROMPT + userMessageFor(finding), "utf8");
    return worstCaseMicro({ model: this.id, requestBytes, maxTokens: this.maxTokens, fallbacks: this.fallbacks });
  }

  async review(finding: Finding, ctx: ReviewContext): Promise<ReviewOutcome> {
    const request = buildRequest(finding, {
      model: this.id,
      effort: this.effort,
      maxTokens: this.maxTokens,
      fallbacks: this.fallbacks,
    });

    let message: ReviewMessage;
    try {
      // Streamed, and collected by the SDK: a review can think for minutes and
      // a streamed request does not sit on an idle connection.
      message = await this.sdk().beta.messages.stream(request, { timeout: this.timeoutMs }).finalMessage();
    } catch (error) {
      return describeError(error);
    }

    const call: CallRecord = {
      model: message.model,
      usage: pickUsage(message.usage),
      cost_usd_micro: costOfResponse(message.model, message.usage),
      stop_reason: message.stop_reason,
    };
    const unavailable = (reason: "refusal" | "max_tokens" | "schema" | "stop", detail: string): ReviewOutcome => ({
      ok: false,
      reason,
      detail,
      call,
      fatal: false,
    });

    // The stop reason is read before the content: a refusal or a cut-off
    // reply can still carry text that looks like an answer.
    if (message.stop_reason === "refusal") {
      return unavailable("refusal", `the model declined (category: ${refusalCategory(message.stop_details)})`);
    }
    if (message.stop_reason === "max_tokens") {
      return unavailable("max_tokens", `the reply was cut off at max_tokens=${this.maxTokens}`);
    }
    if (message.stop_reason === "schema_enforcement_failed") {
      return unavailable("schema", "the reply never matched the output schema");
    }
    if (message.stop_reason !== "end_turn") {
      return unavailable("stop", `unexpected stop_reason ${String(message.stop_reason)}`);
    }
    const parsed = ReviewerOutputSchema.safeParse(message.parsed_output);
    if (!parsed.success) {
      return unavailable("schema", "the reply did not parse as a verdict");
    }

    const verdict: Verdict = {
      schema: 1,
      finding_id: finding.id,
      verdict: parsed.data.verdict,
      action: parsed.data.action,
      reasons: parsed.data.reasons,
      reviewer: this.id,
      model: message.model,
      prompt_hash: PROMPT_HASH,
      cache_key: ctx.cacheKey,
      usage: call.usage,
      cost_usd_micro: call.cost_usd_micro,
      reviewed_at: isoSeconds(ctx.now()),
    };
    return { ok: true, verdict, call };
  }
}

function describeError(error: unknown): ReviewOutcome {
  const fail = (reason: "api_error" | "timeout" | "schema", detail: string, fatal: boolean): ReviewOutcome => ({
    ok: false,
    reason,
    detail,
    call: null,
    fatal,
  });
  // Most specific first. These would fail the same way on every finding.
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError ||
    error instanceof Anthropic.PaymentRequiredError ||
    error instanceof Anthropic.NotFoundError ||
    error instanceof Anthropic.BadRequestError
  ) {
    return fail("api_error", `${error.name} (HTTP ${error.status}): ${error.message}`, true);
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return fail("timeout", "the request timed out", false);
  }
  if (error instanceof Anthropic.APIError) {
    return fail("api_error", `${error.name} (HTTP ${error.status ?? "none"}): ${error.message}`, false);
  }
  if (error instanceof Anthropic.CredentialsError) {
    return fail("api_error", `no credentials: ${error.message}`, true);
  }
  if (error instanceof Anthropic.AnthropicError) {
    // What is left is the SDK failing to parse the structured output.
    return fail("schema", `${error.name}: ${error.message}`, false);
  }
  return fail("api_error", error instanceof Error ? `${error.name}: ${error.message}` : String(error), false);
}

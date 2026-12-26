// Prices and cost arithmetic, in integers.
//
// US$1 per million tokens is exactly 1,000 nano-dollars per token, so every
// price below is an integer and a cost never passes through a float.
// Costs are reported in micro-dollars (US$1 = 1,000,000), rounded up.

export interface Price {
  input_nano: number;
  output_nano: number;
  cache_read_nano: number;
  cache_write_5m_nano: number;
  cache_write_1h_nano: number;
}

/**
 * `cacheReadUsd` omitted: a cache read is priced as fresh input, an upper
 * bound. Cache writes use the usual multipliers of the input price (1.25 for
 * five minutes, 2 for one hour). The reviewer sends no cache_control, so the
 * cache columns are normally zero and only matter if that changes.
 */
function price(inputUsdPerMTok: number, outputUsdPerMTok: number, cacheReadUsdPerMTok?: number): Price {
  const input = Math.round(inputUsdPerMTok * 1000);
  return {
    input_nano: input,
    output_nano: Math.round(outputUsdPerMTok * 1000),
    cache_read_nano: cacheReadUsdPerMTok === undefined ? input : Math.round(cacheReadUsdPerMTok * 1000),
    cache_write_5m_nano: Math.ceil(input * 1.25),
    cache_write_1h_nano: input * 2,
  };
}

/** List prices per million tokens, as of the table cached on 2026-12-10. Edit here when they change. */
export const PRICES: Record<string, Price> = {
  "claude-fable-5-2": price(8, 40, 0.2),
  "claude-fable-5-1": price(10, 50),
  "claude-opus-5-6": price(4, 20, 0.2),
  "claude-opus-5": price(5, 25),
  "claude-opus-4-8": price(5, 25),
  "claude-sonnet-5-6": price(2, 10, 0.1),
  "claude-haiku-5-5": price(0.1, 0.5),
  stub: price(0, 0, 0),
};

/**
 * Models a refused request may be re-run on. For claude-fable-5-2 the
 * permitted targets are these three; routing is decided by the server.
 */
export const FALLBACK_TARGETS: Record<string, string[]> = {
  "claude-fable-5-2": ["claude-fable-5-1", "claude-opus-4-8", "claude-opus-5"],
};

function maxPrice(models: string[]): Price {
  const known = models.map((m) => PRICES[m]).filter((p): p is Price => p !== undefined);
  const pool = known.length === models.length && known.length > 0 ? known : Object.values(PRICES);
  const top = (pick: (p: Price) => number) => Math.max(...pool.map(pick));
  return {
    input_nano: top((p) => p.input_nano),
    output_nano: top((p) => p.output_nano),
    cache_read_nano: top((p) => p.cache_read_nano),
    cache_write_5m_nano: top((p) => p.cache_write_5m_nano),
    cache_write_1h_nano: top((p) => p.cache_write_1h_nano),
  };
}

/** The price used for a model; an unknown model is priced at the dearest row of the table. */
export function priceFor(model: string): { price: Price; known: boolean } {
  const p = PRICES[model];
  return p ? { price: p, known: true } : { price: maxPrice([]), known: false };
}

export interface CostableUsage {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
}

function nanoCost(model: string, u: CostableUsage): number {
  const { price: p } = priceFor(model);
  const created = u.cache_creation_input_tokens ?? 0;
  const c5 = u.cache_creation?.ephemeral_5m_input_tokens ?? 0;
  const c1 = u.cache_creation?.ephemeral_1h_input_tokens ?? 0;
  // Without the breakdown, every cache write is priced at the one-hour rate.
  const writes = u.cache_creation ? c5 * p.cache_write_5m_nano + c1 * p.cache_write_1h_nano : created * p.cache_write_1h_nano;
  return (
    (u.input_tokens ?? 0) * p.input_nano +
    (u.output_tokens ?? 0) * p.output_nano +
    (u.cache_read_input_tokens ?? 0) * p.cache_read_nano +
    writes
  );
}

const toMicro = (nano: number): number => Math.ceil(nano / 1000);

/** Cost of one usage record on one model, in micro-dollars, rounded up. */
export function costMicro(model: string, usage: CostableUsage): number {
  return toMicro(nanoCost(model, usage));
}

export interface IterationUsage extends CostableUsage {
  type?: string;
  model?: string | null;
}

/**
 * Cost of a whole response. When a refused request was re-run on another
 * model, `usage.iterations` lists each attempt with its own model, and each is
 * priced at that model's rate. The larger of that sum and the top-level usage
 * priced at the answering model is kept, so the ledger errs high.
 */
export function costOfResponse(
  answeringModel: string,
  usage: CostableUsage & { iterations?: IterationUsage[] | null },
): number {
  const top = nanoCost(answeringModel, usage);
  const perAttempt = (usage.iterations ?? []).reduce(
    (sum, it) => sum + nanoCost(it.model ?? answeringModel, it),
    0,
  );
  return toMicro(Math.max(top, perAttempt));
}

/**
 * The most one call can cost, in micro-dollars. This is what the ledger
 * reserves before the call is made.
 *
 * - Input: one token per UTF-8 byte of the request text (a token is never
 *   shorter than a byte) plus 2,000 tokens for the output schema and framing.
 * - Output: the whole of max_tokens. Thinking is billed as output and is
 *   bounded by the same limit.
 * - Price: the dearest of the requested model and the models a refusal may
 *   fall back to.
 * - Attempts: two when fallbacks are on. A refusal that arrives mid-stream is
 *   billed, and the re-run on the fallback model is billed again.
 */
export function worstCaseMicro(opts: {
  model: string;
  requestBytes: number;
  maxTokens: number;
  fallbacks: boolean;
}): number {
  const models = opts.fallbacks ? [opts.model, ...(FALLBACK_TARGETS[opts.model] ?? [])] : [opts.model];
  const unknownTargets = opts.fallbacks && FALLBACK_TARGETS[opts.model] === undefined;
  const p = unknownTargets ? maxPrice([]) : maxPrice(models);
  const oneAttempt = (opts.requestBytes + 2000) * p.input_nano + opts.maxTokens * p.output_nano;
  return toMicro(oneAttempt * (opts.fallbacks ? 2 : 1));
}

export function usdToMicro(usd: number): number {
  return Math.round(usd * 1_000_000);
}

export function microToUsdText(micro: number): string {
  const cents = Math.ceil(micro / 100); // hundredths of a cent
  const whole = Math.floor(cents / 10000);
  const frac = String(cents % 10000).padStart(4, "0");
  return `US$${whole}.${frac}`;
}

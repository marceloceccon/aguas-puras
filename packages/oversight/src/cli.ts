#!/usr/bin/env node
// Command line for the oversight harness. Run with: node src/cli.ts <command>
//
//   review     review a findings file and write what the site may show
//   calibrate  measure a reviewer with planted errors
//   cases      print the planted cases as JSON lines
//   ping       one small request to the real model: does the key work, and at what cost
//
// The real reviewer needs ANTHROPIC_API_KEY in the environment. Nothing here
// reads a key from a file, and no command spends money unless --reviewer claude
// (or `ping`) is asked for.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import * as z from "zod/v4";
import { VerdictCache } from "./cache.ts";
import { calibrate } from "./calibrate.ts";
import { PROMPT_HASH } from "./hash.ts";
import { Ledger } from "./ledger.ts";
import { costOfResponse, microToUsdText, usdToMicro } from "./pricing.ts";
import { reviewRecords } from "./records.ts";
import { reviewFindings } from "./review.ts";
import { ClaudeReviewer, DEFAULT_MODEL, type Effort, EFFORTS, FALLBACK_BETA } from "./reviewers/claude.ts";
import { StubReviewer } from "./reviewers/stub.ts";
import { isoSeconds, type Reviewer } from "./reviewers/types.ts";
import { ContractError, findingId, parseFindingsFile } from "./schema.ts";
import { cleanControls, plantedCases } from "./seed.ts";
import { buildPublished, decide } from "./state.ts";

const USAGE = `usage: node src/cli.ts <command> [options]

  review     --in <findings.json> --out <dir>
             [--reviewer stub|claude] [--model ${DEFAULT_MODEL}] [--effort high] [--max-tokens 12000]
             [--cap-usd 5] [--month-cap-usd 40] [--concurrency 2] [--ledger <file>] [--no-fallbacks]
             [--records <dir>]   also write <dir>/review.jsonl for the proof log
  calibrate  --out <dir> [--per-class 10] [--clean 10] [--seed 1] [--concurrency 4]
             [--reviewer stub|claude] [--model ...] [--effort high] [--max-tokens 12000]
             [--cap-usd 5] [--month-cap-usd 40] [--ledger <file>] [--no-fallbacks]
  cases      [--per-class 3] [--clean 3] [--seed 1]
  ping       [--model ${DEFAULT_MODEL}] [--no-fallbacks]

The default reviewer is the stub: no key, no cost, and no judgement.`;

const OPTIONS = {
  in: { type: "string" },
  out: { type: "string" },
  reviewer: { type: "string", default: "stub" },
  model: { type: "string", default: DEFAULT_MODEL },
  effort: { type: "string", default: "high" },
  "max-tokens": { type: "string", default: "12000" },
  "cap-usd": { type: "string", default: "5" },
  "month-cap-usd": { type: "string", default: "40" },
  concurrency: { type: "string" },
  ledger: { type: "string" },
  records: { type: "string" },
  "no-fallbacks": { type: "boolean", default: false },
  "per-class": { type: "string" },
  clean: { type: "string" },
  seed: { type: "string", default: "1" },
  help: { type: "boolean", default: false },
} as const;

type Flags = ReturnType<typeof parseArgs<{ options: typeof OPTIONS }>>["values"];

class UsageError extends Error {}

function number(flags: Flags, name: keyof Flags, fallback: number, min = 0): number {
  const raw = flags[name];
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min) throw new UsageError(`--${name} must be a number of at least ${min}`);
  return n;
}

function need(flags: Flags, name: "in" | "out"): string {
  const v = flags[name];
  if (!v) throw new UsageError(`--${name} is required`);
  return resolve(v);
}

function makeReviewer(flags: Flags): Reviewer {
  if (flags.reviewer === "stub") return new StubReviewer();
  if (flags.reviewer !== "claude") throw new UsageError(`--reviewer must be stub or claude`);
  const effort = flags.effort as Effort;
  if (!EFFORTS.includes(effort)) throw new UsageError(`--effort must be one of ${EFFORTS.join(", ")}`);
  return new ClaudeReviewer({
    model: flags.model,
    effort,
    maxTokens: Math.round(number(flags, "max-tokens", 12000, 1024)),
    fallbacks: !flags["no-fallbacks"],
  });
}

function makeLedger(flags: Flags, outDir: string): Ledger {
  const run = `run-${new Date().toISOString().replace(/[-:.]/g, "").slice(0, 15)}-${process.pid}`;
  return new Ledger(flags.ledger ? resolve(flags.ledger) : join(outDir, "ledger.jsonl"), {
    run,
    runCapMicro: usdToMicro(number(flags, "cap-usd", 5)),
    monthCapMicro: usdToMicro(number(flags, "month-cap-usd", 40)),
  });
}

function announce(reviewer: Reviewer, ledger: Ledger): void {
  const label = reviewer.id === "stub" ? "stub (no model, no judgement)" : `${reviewer.id}, effort ${reviewer.effort}`;
  console.error(`reviewer: ${label}`);
  console.error(`prompt:   ${PROMPT_HASH}`);
  console.error(`caps:     ${microToUsdText(ledger.runCapMicro)} this run, ${microToUsdText(ledger.monthCapMicro)} this month (spent this month: ${microToUsdText(ledger.monthSpentMicro())})`);
  console.error(`ledger:   ${ledger.path}`);
}

async function review(flags: Flags): Promise<number> {
  const inPath = need(flags, "in");
  const outDir = need(flags, "out");
  const findings = parseFindingsFile(readFileSync(inPath, "utf8"));
  mkdirSync(outDir, { recursive: true });
  const reviewer = makeReviewer(flags);
  const ledger = makeLedger(flags, outDir);
  const cache = new VerdictCache(join(outDir, "verdicts.jsonl"));
  announce(reviewer, ledger);
  if (findings[0]) console.error(`worst case per call: ${microToUsdText(reviewer.worstCaseMicro(findings[0]))}`);
  // An id that this package would compute differently means the two sides
  // read the id rule differently. Nothing is refused for it; it is reported.
  const idMismatches = findings.filter((f) => findingId(f) !== f.id).length;
  if (idMismatches > 0) console.error(`warning: ${idMismatches} finding id(s) differ from this package's reading of the id rule`);
  const real = findings.filter((f) => !f.synthetic).length;
  if (reviewer.id === "stub" && real > 0) {
    console.error(`note: ${real} finding(s) are about real data. The stub does not review them: they stay "review_unavailable".`);
  }

  const run = await reviewFindings(findings, {
    reviewer,
    cache,
    ledger,
    concurrency: Math.round(number(flags, "concurrency", 2, 1)),
    onResult: (r, done, total) => {
      const what = r.verdict ? `${r.verdict.verdict}/${r.verdict.action}` : `no verdict (${r.unavailable?.reason})`;
      console.error(`  [${done}/${total}] ${r.finding.id} ${r.cached ? "cached " : ""}${what}`);
    },
  });

  const notesReadPath = join(outDir, "notes-read.txt");
  const notesRead = existsSync(notesReadPath)
    ? new Set(readFileSync(notesReadPath, "utf8").split("\n").map((l) => l.trim()).filter(Boolean))
    : undefined;
  const items = run.results.map((r) => ({ finding: r.finding, verdict: r.verdict }));
  const published = buildPublished(items, { reviewer: reviewer.id, generatedAt: isoSeconds(new Date()), notesRead });
  writeFileSync(join(outDir, "published.json"), JSON.stringify(published, null, 1) + "\n");
  // Everything, including what may not be shown and the reviewer's notes. Private.
  const internal = run.results.map((r) => {
    const d = decide(r.finding, r.verdict);
    return { finding: r.finding, state: d.state, verdict: r.verdict, enforced: d.enforced, unavailable: r.unavailable ?? null };
  });
  writeFileSync(join(outDir, "internal.json"), JSON.stringify({ schema: 1, reviewer: reviewer.id, items: internal }, null, 1) + "\n");

  if (flags.records) {
    // What was decided about each finding today, for the day's proof manifest.
    const dir = resolve(flags.records);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "review.jsonl"), reviewRecords(items).map((r) => JSON.stringify(r)).join("\n") + (items.length ? "\n" : ""));
  }

  console.log(JSON.stringify({
    reviewer: reviewer.id,
    findings: findings.length,
    counts: published.counts,
    id_mismatches: idMismatches,
    calls: run.calls,
    cached: run.cached,
    cost_this_run: microToUsdText(ledger.runSpentMicro()),
    stopped: run.stopped,
    out: outDir,
  }, null, 1));
  return run.stopped?.startsWith("stopped after a failure") ? 3 : 0;
}

async function calibrateCommand(flags: Flags): Promise<number> {
  const outDir = need(flags, "out");
  mkdirSync(outDir, { recursive: true });
  const reviewer = makeReviewer(flags);
  const ledger = makeLedger(flags, outDir);
  const cache = new VerdictCache(join(outDir, "verdicts.jsonl"));
  announce(reviewer, ledger);
  const perClass = Math.round(number(flags, "per-class", 10, 1));
  const clean = Math.round(number(flags, "clean", 10, 0));
  let last = 0;
  const { calibration } = await calibrate({
    reviewer,
    cache,
    ledger,
    perClass,
    clean,
    seed: flags.seed,
    concurrency: Math.round(number(flags, "concurrency", 4, 1)),
    outDir,
    onProgress: (done, total) => {
      if (done === total || done - last >= 10) {
        last = done;
        console.error(`  ${done}/${total} cases, ${microToUsdText(ledger.runSpentMicro())} this run`);
      }
    },
  });
  const line = (name: string, c: { reviewed: number; caught: number; missed: number; unavailable: number; stopped_by_code_anyway: number }) =>
    `  ${name.padEnd(22)} caught ${String(c.caught).padStart(3)} of ${String(c.reviewed).padStart(3)}, missed ${c.missed}, no verdict ${c.unavailable}, stopped by code anyway ${c.stopped_by_code_anyway}`;
  console.log(`reviewer ${calibration.reviewer} (${calibration.measures})`);
  for (const [name, c] of Object.entries(calibration.classes)) console.log(line(name, c));
  console.log(`  ${"clean controls".padEnd(22)} false alarms ${calibration.clean.false_alarms} of ${calibration.clean.reviewed}, no verdict ${calibration.clean.unavailable}`);
  console.log(`  calls ${calibration.calls_this_run}, cached ${calibration.cached_this_run}, cost this run ${microToUsdText(calibration.cost_this_run_usd_micro)}, all verdicts ${microToUsdText(calibration.cost_all_verdicts_usd_micro)}`);
  if (calibration.stopped) console.log(`  stopped early: ${calibration.stopped}`);
  console.log(`  ${calibration.complete ? "complete" : "INCOMPLETE: run again to resume"}; written to ${outDir}`);
  return calibration.stopped?.startsWith("stopped after a failure") ? 3 : 0;
}

function casesCommand(flags: Flags): number {
  const perClass = Math.round(number(flags, "per-class", 3, 0));
  const clean = Math.round(number(flags, "clean", 3, 0));
  for (const c of [...plantedCases(perClass, flags.seed), ...cleanControls(clean, flags.seed)]) {
    console.log(JSON.stringify(c));
  }
  return 0;
}

async function ping(flags: Flags): Promise<number> {
  // The same request surface the reviewer uses: the beta endpoint, a
  // structured output, the effort setting and, unless switched off, the
  // server-side fallback.
  const client = new Anthropic();
  const started = Date.now();
  const message = await client.beta.messages
    .stream({
      model: flags.model,
      max_tokens: 2048,
      ...(flags["no-fallbacks"] ? {} : { betas: [FALLBACK_BETA], fallbacks: "default" as const }),
      messages: [{ role: "user", content: "Reply with pong set to true." }],
      output_config: { effort: "low", format: betaZodOutputFormat(z.object({ pong: z.boolean() })) },
    })
    .finalMessage();
  console.log(JSON.stringify({
    asked: flags.model,
    answered_by: message.model,
    stop_reason: message.stop_reason,
    parsed_output: message.parsed_output,
    usage: message.usage,
    cost: microToUsdText(costOfResponse(message.model, message.usage)),
    seconds: Math.round((Date.now() - started) / 100) / 10,
  }, null, 1));
  return message.stop_reason === "end_turn" ? 0 : 1;
}

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  const { values: flags } = parseArgs({ args: rest, options: OPTIONS, allowPositionals: false });
  if (!command || flags.help || command === "help" || command === "--help") {
    console.log(USAGE);
    return command ? 0 : 2;
  }
  switch (command) {
    case "review":
      return review(flags);
    case "calibrate":
      return calibrateCommand(flags);
    case "cases":
      return casesCommand(flags);
    case "ping":
      return ping(flags);
    default:
      throw new UsageError(`unknown command "${command}"`);
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    if (error instanceof UsageError || error instanceof ContractError) {
      console.error(`error: ${error.message}`);
      if (error instanceof UsageError) console.error(`\n${USAGE}`);
      process.exitCode = 2;
    } else if (error instanceof Anthropic.APIError) {
      console.error(`API error ${error.status ?? ""}: ${error.message}`);
      process.exitCode = 3;
    } else if (error instanceof Anthropic.AnthropicError) {
      console.error(`SDK error: ${error.message}`);
      process.exitCode = 3;
    } else {
      throw error;
    }
  },
);

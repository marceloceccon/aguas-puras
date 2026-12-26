#!/usr/bin/env node
// aguas-proof: seal a day, verify a log, prove one record, check a proof.
//
//   node src/cli.ts seal   --records DIR --log DIR --day YYYY-MM-DD --kind real|synthetic [--tsa freetsa,digicert | --no-tsa]
//   node src/cli.ts verify --log DIR [--records DIR] [--no-tokens] [--allow-unanchored]
//   node src/cli.ts prove  --log DIR --records DIR --day YYYY-MM-DD --type sample --match '{"point":"…","day":"…"}' [--out FILE]
//   node src/cli.ts check  --log DIR --proof FILE

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import type { Json } from "./canonical.ts";
import { isRecordType } from "./records.ts";
import type { InclusionProof, Step } from "./verify.ts";
import { checkProofFile, prove, seal, verifyLog } from "./node/log.ts";

function parse(argv: string[]): { cmd: string; flags: Record<string, string | true> } {
  const [cmd = "help", ...rest] = argv;
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]!;
    if (!a.startsWith("--")) throw new Error(`unexpected argument ${a}`);
    const next = rest[i + 1];
    if (next === undefined || next.startsWith("--")) flags[a.slice(2)] = true;
    else {
      flags[a.slice(2)] = next;
      i++;
    }
  }
  return { cmd, flags };
}

function need(flags: Record<string, string | true>, name: string): string {
  const v = flags[name];
  if (typeof v !== "string") throw new Error(`--${name} is required`);
  return v;
}

function report(steps: Step[]): boolean {
  for (const s of steps) console.log(`${s.ok ? "ok  " : "FAIL"}  ${s.name}: ${s.detail}`);
  const bad = steps.filter((s) => !s.ok).length;
  console.log(bad ? `\n${bad} check(s) failed.` : `\nAll ${steps.length} checks passed.`);
  return bad === 0;
}

function commit(): string {
  try {
    return "git:" + execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "unknown";
  }
}

async function main(): Promise<number> {
  const { cmd, flags } = parse(process.argv.slice(2));
  switch (cmd) {
    case "seal": {
      const authorities = flags["no-tsa"] ? [] : (typeof flags.tsa === "string" ? flags.tsa : "freetsa,digicert").split(",").filter(Boolean);
      const res = await seal({
        recordsDir: need(flags, "records"),
        logDir: need(flags, "log"),
        day: need(flags, "day"),
        kind: need(flags, "kind"),
        createdAt: typeof flags["created-at"] === "string" ? flags["created-at"] : undefined,
        code: typeof flags.code === "string" ? flags.code : commit(),
        authorities
      });
      console.log(res.already ? `day ${res.manifest.day} was already sealed with the same content` : `sealed day ${res.manifest.day} as seq ${res.manifest.seq}`);
      console.log(`manifest sha256 ${res.hash}`);
      for (const [t, head] of Object.entries(res.manifest.trees)) console.log(`  ${t.padEnd(9)} ${String(head.n).padStart(6)} records  root ${head.root}`);
      for (const a of res.anchors) console.log(`  token ${a.authority}: ${a.verified ? `verified, dated ${a.gen_time}` : `NOT verified (${a.detail})`}`);
      if (res.anchors.length === 0) console.log("  no timestamp requested: this day is NOT anchored");
      return res.anchors.length === 0 || res.anchors.some((a) => a.verified) ? 0 : 2;
    }
    case "verify": {
      const ok = report(verifyLog({ logDir: need(flags, "log"), recordsDir: typeof flags.records === "string" ? flags.records : undefined, tokens: !flags["no-tokens"], allowUnanchored: flags["allow-unanchored"] === true }));
      return ok ? 0 : 1;
    }
    case "prove": {
      const type = need(flags, "type");
      if (!isRecordType(type)) throw new Error(`unknown record type ${type}`);
      const proof = prove({ logDir: need(flags, "log"), recordsDir: need(flags, "records"), day: need(flags, "day"), type, match: JSON.parse(need(flags, "match")) as Record<string, Json> });
      const text = JSON.stringify(proof, null, 1) + "\n";
      if (typeof flags.out === "string") writeFileSync(flags.out, text);
      else process.stdout.write(text);
      return 0;
    }
    case "check": {
      const proof = JSON.parse(readFileSync(need(flags, "proof"), "utf8")) as InclusionProof;
      return report(checkProofFile(proof, need(flags, "log"))) ? 0 : 1;
    }
    default:
      console.log(readFileSync(new URL(import.meta.url), "utf8").split("\n").slice(1, 8).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
      return cmd === "help" ? 0 : 1;
  }
}

main().then((code) => process.exit(code), (err) => {
  console.error(`error: ${err instanceof Error ? err.message : err}`);
  process.exit(1);
});

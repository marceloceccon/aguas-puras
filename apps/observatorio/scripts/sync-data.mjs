// Copy one data set into public/data, where the build and the page read it.
//
//   node scripts/sync-data.mjs            real data if it has been built, else synthetic
//   AGUAS_DATA=synthetic node scripts/sync-data.mjs
//   AGUAS_TERRAIN=0 ...                   without the baked relief
//
// public/data is not in Git: the agency's data and everything derived from it
// stay on the machine that builds them.

import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(APP, "..", "..", "data");
const kind = process.env.AGUAS_DATA ?? (existsSync(join(DATA, "real", "bundle", "meta.json")) ? "real" : "synthetic");
const src = join(DATA, kind);
const out = join(APP, "public", "data");

if (!existsSync(join(src, "bundle", "meta.json"))) {
  console.error(`no bundle in ${src}. Run, from pipeline/:  python3 -m aguas build${kind === "synthetic" ? " --synthetic" : ""}`);
  process.exit(1);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
cpSync(join(src, "bundle"), out, { recursive: true });

const optional = [
  [join(src, "audit", "report.json"), join(out, "audit", "report.json")],
  [join(src, "audit", "scoreboard.json"), join(out, "audit", "scoreboard.json")],
  [join(src, "oversight", "published.json"), join(out, "oversight", "published.json")],
  [join(src, "oversight", "calibration.json"), join(out, "oversight", "calibration.json")],
  [join(DATA, "calibration", "calibration.json"), join(out, "oversight", "calibration.json")],
  [join(src, "proof"), join(out, "proof")],
  // AGUAS_TERRAIN=0 leaves the relief out, as on a machine that never baked it.
  ...(process.env.AGUAS_TERRAIN === "0" ? [] : [[join(DATA, "terrain"), join(out, "terrain")]])
];
const present = [];
for (const [from, to] of optional) {
  if (!existsSync(from)) continue;
  mkdirSync(dirname(to), { recursive: true });
  cpSync(from, to, { recursive: true });
  present.push(to.slice(out.length + 1));
}
writeFileSync(join(out, "parts.json"), JSON.stringify({ kind, parts: present }) + "\n");
console.log(`public/data ← ${kind}: bundle${present.length ? ", " + present.join(", ") : ""}`);

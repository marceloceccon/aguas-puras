// Render one share card per point into public/cards/<id>.png.
//
//   node scripts/cards.ts
//
// SVG is rasterised by sharp (librsvg), so no browser is needed.

import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { cardSvg } from "../src/lib/card.ts";
import type { Meta, Point, Samples } from "../src/lib/types.ts";

const APP = join(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(APP, "public", "data");
const OUT = join(APP, "public", "cards");

const meta = JSON.parse(readFileSync(join(DATA, "meta.json"), "utf8")) as Meta;
const points = JSON.parse(readFileSync(join(DATA, "points.json"), "utf8")) as Point[];
const firstYear = Number(meta.counts.first_day.slice(0, 4));
const lastYear = Number(meta.counts.last_day.slice(0, 4));

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
let bytes = 0;
for (const p of points) {
  const samples = JSON.parse(readFileSync(join(DATA, "samples", `${p.id}.json`), "utf8")) as Samples;
  const svg = cardSvg(p, samples, { synthetic: meta.synthetic, firstYear, lastYear });
  const info = await sharp(Buffer.from(svg)).png({ compressionLevel: 9, palette: true }).toFile(join(OUT, `${p.id}.png`));
  bytes += info.size;
}
console.log(`${points.length} cards, ${(bytes / 1024).toFixed(0)} KB in public/cards`);

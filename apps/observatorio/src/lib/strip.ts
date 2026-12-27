// The record of one point as a strip: one row per year, one cell per week.
// The same layout is used by the page, by the share card and, as a texture,
// by the 3D scene. Every cell is a published sample or an empty week.

import type { Samples } from "./types.ts";

export const STRIP_COLS = 53;

/** Colour by sample class: 0 no count, 1 up to 800, 2 above 800, 3 above 2,000. */
export const CLASS_COLOR = ["#3a4656", "#56b4e9", "#f0e442", "#d55e00"] as const;
export const EMPTY_COLOR = "#141c28";

export type StripCell = { year: number; col: number; cls: number; index: number };
export type Strip = { firstYear: number; lastYear: number; cells: StripCell[] };

function dayOfYear(day: string): number {
  const y = Number(day.slice(0, 4));
  const m = Number(day.slice(5, 7));
  const d = Number(day.slice(8, 10));
  return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86_400_000);
}

/** Place every sample in its (year, week-of-year) cell. When a week holds
 *  several samples, the latest one is drawn; the table below lists them all. */
export function buildStrip(samples: Pick<Samples, "day" | "cls">, firstYear?: number, lastYear?: number): Strip {
  const byCell = new Map<string, StripCell>();
  let lo = Infinity;
  let hi = -Infinity;
  samples.day.forEach((day, index) => {
    const year = Number(day.slice(0, 4));
    const col = Math.min(STRIP_COLS - 1, Math.floor(dayOfYear(day) / 7));
    lo = Math.min(lo, year);
    hi = Math.max(hi, year);
    const key = `${year}:${col}`;
    const prior = byCell.get(key);
    if (!prior || samples.day[prior.index]! <= day) byCell.set(key, { year, col, cls: samples.cls[index]!, index });
  });
  return { firstYear: firstYear ?? lo, lastYear: lastYear ?? hi, cells: [...byCell.values()] };
}

/** The strip as SVG markup (no outer <svg>), `width` wide, origin at (x, y). */
export function stripSvg(strip: Strip, x: number, y: number, width: number, rowH: number, opts: { labels?: boolean; labelColor?: string; fontSize?: number } = {}): string {
  const years = strip.lastYear - strip.firstYear + 1;
  const labelW = opts.labels ? (opts.fontSize ?? 11) * 3.2 : 0;
  const cw = (width - labelW) / STRIP_COLS;
  const gap = Math.min(1, cw * 0.12);
  const out: string[] = [];
  out.push(`<rect x="${x + labelW}" y="${y}" width="${(cw * STRIP_COLS).toFixed(2)}" height="${(rowH * years).toFixed(2)}" fill="${EMPTY_COLOR}"/>`);
  for (const c of strip.cells) {
    const cx = x + labelW + c.col * cw;
    const cy = y + (c.year - strip.firstYear) * rowH;
    out.push(`<rect x="${cx.toFixed(2)}" y="${cy.toFixed(2)}" width="${(cw - gap).toFixed(2)}" height="${(rowH - gap).toFixed(2)}" fill="${CLASS_COLOR[c.cls] ?? CLASS_COLOR[0]}"/>`);
  }
  if (opts.labels) {
    for (let yr = strip.firstYear; yr <= strip.lastYear; yr++) {
      const edge = yr === strip.firstYear || yr === strip.lastYear;
      if (!edge && (yr % 5 !== 0 || yr - strip.firstYear < 2 || strip.lastYear - yr < 2)) continue;
      out.push(`<text x="${x}" y="${(y + (yr - strip.firstYear) * rowH + rowH * 0.82).toFixed(2)}" font-size="${opts.fontSize ?? 11}" fill="${opts.labelColor ?? "#8fa3b8"}">${yr}</text>`);
    }
  }
  return out.join("");
}

export function stripHeight(strip: Strip, rowH: number): number {
  return (strip.lastYear - strip.firstYear + 1) * rowH;
}

// Read the data bundle at build time. Server components only.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Meta, Point, Samples } from "./types.ts";

const DIR = join(process.cwd(), "public", "data");

function read<T>(name: string): T {
  const file = join(DIR, name);
  if (!existsSync(file)) {
    throw new Error(`public/data/${name} is missing. Run "pnpm --filter @aguas/observatorio data" after building a bundle with the pipeline.`);
  }
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

export function optional<T>(name: string): T | null {
  const file = join(DIR, name);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : null;
}

let meta: Meta | null = null;
let points: Point[] | null = null;

export function getMeta(): Meta {
  return (meta ??= read<Meta>("meta.json"));
}

export function getPoints(): Point[] {
  return (points ??= read<Point[]>("points.json"));
}

export function getPoint(id: string): Point | undefined {
  return getPoints().find((p) => p.id === id);
}

export function getSamples(id: string): Samples {
  return read<Samples>(`samples/${id}.json`);
}

export function yearSpan(): { first: number; last: number } {
  const m = getMeta();
  return { first: Number(m.counts.first_day.slice(0, 4)), last: Number(m.counts.last_day.slice(0, 4)) };
}

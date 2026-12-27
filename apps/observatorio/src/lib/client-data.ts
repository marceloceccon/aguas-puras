"use client";

// Load the binary parts of the bundle in the browser.

import { withBase } from "./base.ts";

export type TerrainMeta = {
  width: number; height: number;
  bounds: { latN: number; latS: number; lonW: number; lonE: number };
  km_per_col: number; km_per_row: number; height_scale: number; max_height_m: number;
  bands_m: number[]; depth_scale: number; bathymetry: boolean; credits: string[];
};

export type Terrain = { meta: TerrainMeta; height: Uint16Array; water: Uint8Array; depth: Uint8Array };
export type Grids = { grid: Uint8Array; state: Uint8Array; value: Uint16Array };

async function bytes(path: string): Promise<ArrayBuffer> {
  const res = await fetch(withBase(path));
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.arrayBuffer();
}

export async function loadGrids(): Promise<Grids> {
  const [grid, state, value] = await Promise.all([bytes("/data/grid.bin"), bytes("/data/state.bin"), bytes("/data/value.bin")]);
  return { grid: new Uint8Array(grid), state: new Uint8Array(state), value: new Uint16Array(value) };
}

/** The baked relief, or null when this build has none (the scene then draws a flat sea). */
export async function loadTerrain(): Promise<Terrain | null> {
  try {
    // parts.json lists what this build carries, so a build without relief asks for nothing.
    const parts = (await (await fetch(withBase("/data/parts.json"))).json()) as { parts: string[] };
    if (!parts.parts.includes("terrain")) return null;
    const res = await fetch(withBase("/data/terrain/meta.json"));
    if (!res.ok) return null;
    const meta = (await res.json()) as TerrainMeta;
    const [h, w, d] = await Promise.all([bytes("/data/terrain/height.u16"), bytes("/data/terrain/water.u8"), bytes("/data/terrain/depth.u8")]);
    return { meta, height: new Uint16Array(h), water: new Uint8Array(w), depth: new Uint8Array(d) };
  } catch {
    return null;
  }
}

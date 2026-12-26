// Geometry of the scene: where a coordinate lands, and where the sun is.
// Pure functions, so they are tested without a GPU.

export type GeoBounds = { latN: number; latS: number; lonW: number; lonE: number };

/** World units are kilometres. X points east, Z points south, Y is up. The
 *  window is small enough (about 40 × 60 km) for a flat local projection. */
export type World = { widthKm: number; heightKm: number; toWorld(lat: number, lon: number): [number, number] };

export function makeWorld(b: GeoBounds): World {
  const midLat = ((b.latN + b.latS) / 2) * (Math.PI / 180);
  const widthKm = (b.lonE - b.lonW) * 111.32 * Math.cos(midLat);
  const heightKm = (b.latN - b.latS) * 110.57;
  return {
    widthKm,
    heightKm,
    toWorld(lat, lon) {
      return [((lon - b.lonW) / (b.lonE - b.lonW) - 0.5) * widthKm, ((b.latN - lat) / (b.latN - b.latS) - 0.5) * heightKm];
    }
  };
}

export const EXAGGERATION = 2.5;

/** Where the sun is, seen from (lat, lon) at a moment in time. Azimuth is
 *  clockwise from north, in degrees; elevation is above the horizon. Standard
 *  low-precision formulas (NOAA), good to a fraction of a degree. */
export function sunPosition(date: Date, lat: number, lon: number): { azimuth: number; elevation: number } {
  const rad = Math.PI / 180;
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const dayOfYear = Math.floor((date.getTime() - start) / 86_400_000);
  const hours = date.getUTCHours() + date.getUTCMinutes() / 60 + date.getUTCSeconds() / 3600;
  const g = ((2 * Math.PI) / 365) * (dayOfYear - 1 + (hours - 12) / 24);
  const eqTime = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g) + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const solarMinutes = hours * 60 + eqTime + 4 * lon;
  const hourAngle = (solarMinutes / 4 - 180) * rad;
  const la = lat * rad;
  const cosZenith = Math.sin(la) * Math.sin(decl) + Math.cos(la) * Math.cos(decl) * Math.cos(hourAngle);
  const zenith = Math.acos(Math.min(1, Math.max(-1, cosZenith)));
  const elevation = 90 - zenith / rad;
  let azimuth = Math.atan2(Math.sin(hourAngle), Math.cos(hourAngle) * Math.sin(la) - Math.tan(decl) * Math.cos(la)) / rad + 180;
  azimuth = ((azimuth % 360) + 360) % 360;
  return { azimuth, elevation };
}

/** The sun as a unit vector in world axes (X east, Y up, Z south). */
export function sunVector(azimuth: number, elevation: number): [number, number, number] {
  const rad = Math.PI / 180;
  const c = Math.cos(elevation * rad);
  return [Math.sin(azimuth * rad) * c, Math.sin(elevation * rad), -Math.cos(azimuth * rad) * c];
}

/** Depth in metres from a baked band value (band index × scale, blurred). */
export function bandDepth(value: number, scale: number, bands: number[]): number {
  if (value === 255) return 2;
  const index = value / scale;
  const i = Math.min(bands.length - 1, Math.max(0, Math.floor(index)));
  const j = Math.min(bands.length - 1, i + 1);
  return bands[i]! + (bands[j]! - bands[i]!) * (index - i);
}

/** Neighbouring points share a spot on screen. Give each one in a cluster its
 *  own level so the markers stack instead of hiding each other. */
export function staggerLevels(xz: ([number, number] | null)[], radiusKm: number, maxLevels: number): number[] {
  const levels = xz.map(() => 0);
  xz.forEach((p, i) => {
    if (!p) return;
    const used = new Set<number>();
    for (let j = 0; j < i; j++) {
      const q = xz[j];
      if (q && Math.hypot(p[0] - q[0], p[1] - q[1]) < radiusKm) used.add(levels[j]!);
    }
    let level = 0;
    while (used.has(level) && level < maxLevels - 1) level++;
    levels[i] = level;
  });
  return levels;
}

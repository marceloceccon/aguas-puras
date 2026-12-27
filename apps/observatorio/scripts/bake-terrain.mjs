// Bake the relief of the island into small files the page can load.
//
//   node scripts/bake-terrain.mjs
//
// Sources, downloaded once into data/raw/terrain/ (not in Git):
//   - Copernicus DEM GLO-30, tile S28 W049, and its water-body mask.
//     © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018,
//     provided under COPERNICUS by the European Union and ESA.
//   - Marine bathymetry bands from the Florianópolis city geoportal
//     (WFS layer Geoportal:batimetria_marinha). No licence is stated, so the
//     baked depth raster stays on the building machine like the agency data.
//
// Output, into data/terrain/ (not in Git):
//   height.u16   metres above sea level × 10, little endian, row 0 = north
//   water.u8     0 land, 1 ocean, 2 lake, 3 river
//   depth.u8     depth band index × 18 after a light blur; 255 = unknown
//   relief.png   shaded relief for the 2D map
//   meta.json    size, bounds, band depths, credits

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fromFile } from "geotiff";
import sharp from "sharp";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
const RAW = join(ROOT, "data", "raw", "terrain");
const OUT = join(ROOT, "data", "terrain");

// The window: the island, both bays and the mainland shore.
const B = { latN: -27.36, latS: -27.87, lonW: -48.7, lonE: -48.32 };
const W = 720;
const H = 1080;
const TILE = { latN: -27, lonW: -49, px: 3600 };
const BANDS = [0, 2, 4, 6, 8, 10, 15, 20, 30, 40, 50, 60, 70]; // shallow edge of each band, metres
const DEPTH_SCALE = 18;

const SOURCES = {
  dem: "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S28_00_W049_00_DEM/Copernicus_DSM_COG_10_S28_00_W049_00_DEM.tif",
  wbm: "https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S28_00_W049_00_DEM/AUXFILES/Copernicus_DSM_COG_10_S28_00_W049_00_WBM.tif",
  bathy: "https://geofloripa.pmf.sc.gov.br/geoserver2/Geoportal/ows?service=WFS&version=2.0.0&request=GetFeature&typeName=Geoportal:batimetria_marinha&outputFormat=application/json&srsName=EPSG:4326"
};

async function download(url, file) {
  if (existsSync(file)) return;
  console.log(`fetching ${url}`);
  const res = await fetch(url, { signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  writeFileSync(file, new Uint8Array(await res.arrayBuffer()));
}

async function readWindow(file, method) {
  const image = await (await fromFile(file)).getImage();
  if (image.getWidth() !== TILE.px || image.getHeight() !== TILE.px) throw new Error(`${file}: unexpected tile size`);
  const left = Math.round((B.lonW - TILE.lonW) * TILE.px);
  const right = Math.round((B.lonE - TILE.lonW) * TILE.px);
  const top = Math.round((TILE.latN - B.latN) * TILE.px);
  const bottom = Math.round((TILE.latN - B.latS) * TILE.px);
  const [band] = await image.readRasters({ window: [left, top, right, bottom], width: W, height: H, resampleMethod: method });
  return band;
}

// Even-odd scanline fill of one polygon (all its rings together) into the grid.
function fillPolygon(rings, value, grid) {
  const edges = [];
  for (const ring of rings) {
    for (let i = 0; i + 1 < ring.length; i++) {
      const x0 = ((ring[i][0] - B.lonW) / (B.lonE - B.lonW)) * W;
      const y0 = ((B.latN - ring[i][1]) / (B.latN - B.latS)) * H;
      const x1 = ((ring[i + 1][0] - B.lonW) / (B.lonE - B.lonW)) * W;
      const y1 = ((B.latN - ring[i + 1][1]) / (B.latN - B.latS)) * H;
      if (y0 !== y1) edges.push(y0 < y1 ? [x0, y0, x1, y1] : [x1, y1, x0, y0]);
    }
  }
  if (!edges.length) return;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const e of edges) {
    yMin = Math.min(yMin, e[1]);
    yMax = Math.max(yMax, e[3]);
  }
  for (let row = Math.max(0, Math.floor(yMin)); row <= Math.min(H - 1, Math.ceil(yMax)); row++) {
    const y = row + 0.5;
    const xs = [];
    for (const [x0, y0, x1, y1] of edges) {
      if (y >= y0 && y < y1) xs.push(x0 + ((y - y0) / (y1 - y0)) * (x1 - x0));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const from = Math.max(0, Math.ceil(xs[i] - 0.5));
      const to = Math.min(W - 1, Math.floor(xs[i + 1] - 0.5));
      for (let col = from; col <= to; col++) grid[row * W + col] = value;
    }
  }
}

function blur(src, valid, radius) {
  const out = new Float32Array(src.length);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (!valid[y * W + x]) continue;
      let sum = 0;
      let n = 0;
      for (let dy = -radius; dy <= radius; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= H) continue;
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= W || !valid[yy * W + xx]) continue;
          sum += src[yy * W + xx];
          n++;
        }
      }
      out[y * W + x] = sum / n;
    }
  }
  return out;
}

function bandDepth(index) {
  const i = Math.min(BANDS.length - 1, Math.max(0, Math.floor(index)));
  const j = Math.min(BANDS.length - 1, i + 1);
  return BANDS[i] + (BANDS[j] - BANDS[i]) * (index - i);
}

async function main() {
  mkdirSync(RAW, { recursive: true });
  mkdirSync(OUT, { recursive: true });
  await download(SOURCES.dem, join(RAW, "dem.tif"));
  await download(SOURCES.wbm, join(RAW, "wbm.tif"));
  let haveBathy = true;
  try {
    await download(SOURCES.bathy, join(RAW, "batimetria.json"));
  } catch (err) {
    haveBathy = false;
    console.warn(`no bathymetry (${err.message}); the sea will be drawn without depth contours`);
  }

  const dem = await readWindow(join(RAW, "dem.tif"), "bilinear");
  const wbm = await readWindow(join(RAW, "wbm.tif"), "nearest");

  const height = new Uint16Array(W * H);
  const water = new Uint8Array(W * H);
  let top = 0;
  for (let i = 0; i < W * H; i++) {
    water[i] = wbm[i] > 0 && wbm[i] < 4 ? wbm[i] : 0;
    const m = water[i] ? 0 : Math.max(0, dem[i]);
    top = Math.max(top, m);
    height[i] = Math.min(65535, Math.round(m * 10));
  }

  const depth = new Uint8Array(W * H).fill(255);
  if (haveBathy) {
    const band = new Float32Array(W * H).fill(-1);
    const features = JSON.parse(readFileSync(join(RAW, "batimetria.json"), "utf8")).features;
    // Shallow bands first, so that where polygons overlap the deeper band wins.
    features.sort((a, b) => b.properties.profund - a.properties.profund);
    for (const f of features) {
      const index = BANDS.indexOf(-f.properties.profund);
      if (index < 0) throw new Error(`unexpected depth band ${f.properties.profund}`);
      const polys = f.geometry.type === "MultiPolygon" ? f.geometry.coordinates : [f.geometry.coordinates];
      for (const rings of polys) fillPolygon(rings, index, band);
    }
    const valid = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) valid[i] = band[i] >= 0 && water[i] ? 1 : 0;
    const smooth = blur(blur(band, valid, 1), valid, 1);
    for (let i = 0; i < W * H; i++) if (valid[i]) depth[i] = Math.min(254, Math.round(smooth[i] * DEPTH_SCALE));
  }

  // Shaded relief for the 2D map: light from the north-west, dark palette.
  const kmPerCol = ((B.lonE - B.lonW) * 111.32 * Math.cos((((B.latN + B.latS) / 2) * Math.PI) / 180)) / W;
  const kmPerRow = ((B.latN - B.latS) * 110.57) / H;
  const rgb = new Uint8Array(W * H * 3);
  const at = (x, y) => height[Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))] / 10;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      let r, g, b;
      if (water[i]) {
        const d = depth[i] === 255 ? 4 : bandDepth(depth[i] / DEPTH_SCALE);
        const t = Math.min(1, d / 50);
        r = 9 - 4 * t; g = 24 - 10 * t; b = 44 - 16 * t;
      } else {
        const dzdx = (at(x + 1, y) - at(x - 1, y)) / (2000 * kmPerCol);
        const dzdy = (at(x, y + 1) - at(x, y - 1)) / (2000 * kmPerRow);
        const z = 3; // vertical exaggeration of the shading only
        const nx = -dzdx * z, ny = -dzdy * z, nz = 1;
        const len = Math.hypot(nx, ny, nz);
        const shade = Math.max(0, (nx * -0.6 + ny * -0.6 + nz * 0.55) / len / 0.98);
        const hgt = Math.min(1, at(x, y) / 500);
        const base = 26 + 30 * hgt;
        r = base * (0.55 + 0.75 * shade) * 0.82; g = base * (0.55 + 0.75 * shade) * 0.98; b = base * (0.55 + 0.75 * shade) * 1.12;
      }
      rgb[i * 3] = Math.min(255, r); rgb[i * 3 + 1] = Math.min(255, g); rgb[i * 3 + 2] = Math.min(255, b);
    }
  }
  // A thin bright line where land meets water.
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      if (water[i]) continue;
      if (water[i - 1] || water[i + 1] || water[i - W] || water[i + W]) {
        rgb[i * 3] = 70; rgb[i * 3 + 1] = 120; rgb[i * 3 + 2] = 150;
      }
    }
  }

  writeFileSync(join(OUT, "height.u16"), new Uint8Array(height.buffer));
  writeFileSync(join(OUT, "water.u8"), water);
  writeFileSync(join(OUT, "depth.u8"), depth);
  await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).png({ compressionLevel: 9 }).toFile(join(OUT, "relief.png"));
  const meta = {
    schema: 1, width: W, height: H, bounds: B, km_per_col: kmPerCol, km_per_row: kmPerRow,
    height_scale: 10, max_height_m: Math.round(top), bands_m: BANDS, depth_scale: DEPTH_SCALE, bathymetry: haveBathy,
    credits: [
      "Relevo: Copernicus DEM GLO-30 © DLR e.V. 2010-2014 e © Airbus Defence and Space GmbH 2014-2018, fornecido sob o COPERNICUS pela União Europeia e ESA.",
      ...(haveBathy ? ["Batimetria: faixas de profundidade do Geoportal da Prefeitura de Florianópolis (camada batimetria_marinha)."] : [])
    ]
  };
  writeFileSync(join(OUT, "meta.json"), JSON.stringify(meta, null, 1) + "\n");
  const sea = water.reduce((n, v) => n + (v ? 1 : 0), 0);
  const known = depth.reduce((n, v) => n + (v !== 255 ? 1 : 0), 0);
  console.log(`terrain ${W}×${H}, ${kmPerCol.toFixed(4)} × ${kmPerRow.toFixed(4)} km per cell, highest ${meta.max_height_m} m, water ${((100 * sea) / (W * H)).toFixed(1)}%, depth known for ${((100 * known) / Math.max(1, sea)).toFixed(1)}% of water`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

// The three things the scene draws: the relief, each point's record, and each
// point's marker. Everything a viewer can read as data comes from the bundle's
// grids through data textures; nothing here invents or interpolates a value.

import * as THREE from "three";
import type { Grids, Terrain } from "@/lib/client-data.ts";
import { STALE_WEEKS } from "@/lib/weeks.ts";
import { bandDepth, EXAGGERATION, type World } from "./geo.ts";

const BG = new THREE.Color("#04070d");
export const COLORS = {
  bg: BG,
  cls1: new THREE.Color("#56b4e9"), // sample up to 800 · status própria
  cls2: new THREE.Color("#f0e442"), // sample above 800
  cls3: new THREE.Color("#d55e00"), // sample above 2,000 · status imprópria
  none: new THREE.Color("#7c8a99")
};

function byteTexture(data: Uint8Array, width: number, height: number, format: THREE.PixelFormat, filter: THREE.MagnificationTextureFilter): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, width, height, format, THREE.UnsignedByteType);
  tex.magFilter = filter;
  tex.minFilter = filter;
  tex.unpackAlignment = 1;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

// ---------------------------------------------------------------- relief

export type Relief = { object: THREE.Object3D; heightAt(x: number, z: number): number; setSun(dir: THREE.Vector3, strength: number): void; dispose(): void };

const RELIEF_VERT = /* glsl */ `
varying vec2 vUv;
varying float vHeight;
varying vec3 vWorld;
void main() {
  vUv = uv;
  vHeight = position.y;
  vWorld = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const RELIEF_FRAG = /* glsl */ `
uniform sampler2D uNormal;   // rgb: surface normal, a: 1 over water
uniform sampler2D uDepth;    // depth band index, scaled
uniform vec3 uSun;
uniform float uSunStrength;
uniform float uDepthScale;
uniform float uTopKm;
uniform vec3 uBg;
uniform vec4 uGeo;           // lonW, lonE, latN, latS
varying vec2 vUv;
varying float vHeight;
varying vec3 vWorld;

void main() {
  vec4 nt = texture2D(uNormal, vUv);
  vec3 n = normalize(nt.xyz * 2.0 - 1.0);
  float water = smoothstep(0.42, 0.58, nt.a);

  // Land: dark, lit by the sun of the date and hour on screen.
  float lambert = max(dot(n, uSun), 0.0);
  float hyp = clamp(vHeight / uTopKm, 0.0, 1.0);
  vec3 base = mix(vec3(0.030, 0.050, 0.064), vec3(0.105, 0.150, 0.160), sqrt(hyp));
  vec3 land = base * (0.42 + 1.55 * lambert * uSunStrength);
  land += vec3(0.010, 0.030, 0.050) * pow(1.0 - max(n.y, 0.0), 1.5);

  // Sea floor: depth bands from the city's bathymetry, with a line at each band edge.
  float band = texture2D(uDepth, vUv).r * 255.0 / uDepthScale;
  float edge = abs(fract(band) - 0.5);
  float line = (1.0 - smoothstep(0.0, 1.5 * fwidth(band) + 1e-4, edge)) * step(0.3, band);
  float deep = clamp(band / 11.0, 0.0, 1.0);
  vec3 sea = mix(vec3(0.010, 0.058, 0.096), vec3(0.003, 0.014, 0.034), deep);
  sea += vec3(0.070, 0.420, 0.600) * line * mix(0.60, 0.16, deep);

  // A graticule every tenth of a degree, so the scene reads as a chart.
  vec2 ll = vec2(mix(uGeo.x, uGeo.y, vUv.x), mix(uGeo.z, uGeo.w, vUv.y)) * 10.0;
  vec2 gr = abs(fract(ll) - 0.5);
  vec2 gw = fwidth(ll) * 1.2 + 1e-5;
  float grat = max(1.0 - smoothstep(0.0, gw.x, 0.5 - gr.x), 1.0 - smoothstep(0.0, gw.y, 0.5 - gr.y));
  sea += vec3(0.05, 0.16, 0.24) * grat * 0.55;

  vec3 col = mix(land, sea, water);
  // The shoreline as a thin line of light.
  float shore = 1.0 - smoothstep(0.0, 0.42, abs(nt.a - 0.5) * 2.0);
  col += vec3(0.16, 0.56, 0.78) * shore * 0.55;

  // Fade into the background at the edge of the window, so it does not end in a cut.
  float border = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
  col = mix(uBg, col, smoothstep(0.0, 0.10, border));

  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function buildRelief(terrain: Terrain | null, world: World, stride: number): Relief {
  if (!terrain) return flatRelief(world);
  const { meta, height, water, depth } = terrain;
  const W = meta.width;
  const H = meta.height;
  const kmX = world.widthKm / W;
  const kmZ = world.heightKm / H;
  const yOf = (i: number): number =>
    water[i] ? (-bandDepth(depth[i]!, meta.depth_scale, meta.bands_m) / 1000) * EXAGGERATION : (height[i]! / meta.height_scale / 1000) * EXAGGERATION;

  // Geometry at a coarser step than the data; shading uses the full-resolution normals below.
  const nx = Math.floor((W - 1) / stride) + 1;
  const nz = Math.floor((H - 1) / stride) + 1;
  const pos = new Float32Array(nx * nz * 3);
  const uv = new Float32Array(nx * nz * 2);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const col = Math.min(W - 1, i * stride);
      const row = Math.min(H - 1, j * stride);
      const k = j * nx + i;
      pos[k * 3] = (col / (W - 1) - 0.5) * world.widthKm;
      pos[k * 3 + 1] = yOf(row * W + col);
      pos[k * 3 + 2] = (row / (H - 1) - 0.5) * world.heightKm;
      uv[k * 2] = col / (W - 1);
      uv[k * 2 + 1] = row / (H - 1);
    }
  }
  const index = new Uint32Array((nx - 1) * (nz - 1) * 6);
  let t = 0;
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i;
      index[t++] = a; index[t++] = a + nx; index[t++] = a + 1;
      index[t++] = a + 1; index[t++] = a + nx; index[t++] = a + nx + 1;
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geometry.setIndex(new THREE.BufferAttribute(index, 1));

  const normals = new Uint8Array(W * H * 4);
  const land = (x: number, y: number): number => {
    const i = Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x));
    return water[i] ? 0 : (height[i]! / meta.height_scale / 1000) * EXAGGERATION;
  };
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = (land(x + 1, y) - land(x - 1, y)) / (2 * kmX);
      const dz = (land(x, y + 1) - land(x, y - 1)) / (2 * kmZ);
      const len = Math.hypot(dx, 1, dz);
      const k = (y * W + x) * 4;
      normals[k] = Math.round((-dx / len) * 127.5 + 127.5);
      normals[k + 1] = Math.round((1 / len) * 127.5 + 127.5);
      normals[k + 2] = Math.round((-dz / len) * 127.5 + 127.5);
      normals[k + 3] = water[y * W + x] ? 255 : 0;
    }
  }
  const normalTex = byteTexture(normals, W, H, THREE.RGBAFormat, THREE.LinearFilter);
  const depthBytes = new Uint8Array(W * H);
  for (let i = 0; i < W * H; i++) depthBytes[i] = water[i] && depth[i] !== 255 ? depth[i]! : 0;
  const depthTex = byteTexture(depthBytes, W, H, THREE.RedFormat, THREE.LinearFilter);

  const material = new THREE.ShaderMaterial({
    vertexShader: RELIEF_VERT,
    fragmentShader: RELIEF_FRAG,
    uniforms: {
      uNormal: { value: normalTex },
      uDepth: { value: depthTex },
      uSun: { value: new THREE.Vector3(0.4, 0.7, 0.4).normalize() },
      uSunStrength: { value: 1 },
      uDepthScale: { value: meta.depth_scale },
      uTopKm: { value: (Math.min(meta.max_height_m, 700) / 1000) * EXAGGERATION },
      uBg: { value: BG },
      uGeo: { value: new THREE.Vector4(meta.bounds.lonW, meta.bounds.lonE, meta.bounds.latN, meta.bounds.latS) }
    }
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;

  // The water surface: a thin, still sheet. The tide here moves at most 1.2 m, invisible at this scale, so it is not animated.
  const sheet = new THREE.Mesh(
    new THREE.PlaneGeometry(world.widthKm, world.heightKm).rotateX(-Math.PI / 2),
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uNormal: { value: normalTex } },
      vertexShader: /* glsl */ `varying vec2 vUv; varying vec3 vPos; void main(){ vUv = vec2(uv.x, 1.0 - uv.y); vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uNormal; varying vec2 vUv; varying vec3 vPos;
        void main(){
          float water = smoothstep(0.5, 0.62, texture2D(uNormal, vUv).a);
          vec3 view = normalize(cameraPosition - vPos);
          float fres = pow(1.0 - max(view.y, 0.0), 3.0);
          float border = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
          float a = water * (0.10 + 0.45 * fres) * smoothstep(0.0, 0.10, border);
          gl_FragColor = vec4(vec3(0.05, 0.20, 0.32), a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    })
  );
  sheet.renderOrder = 1;

  const group = new THREE.Group();
  group.add(mesh, sheet);
  return {
    object: group,
    heightAt(x, z) {
      const col = Math.round((x / world.widthKm + 0.5) * (W - 1));
      const row = Math.round((z / world.heightKm + 0.5) * (H - 1));
      if (col < 0 || col >= W || row < 0 || row >= H) return 0;
      return Math.max(0, yOf(row * W + col));
    },
    setSun(dir, strength) {
      material.uniforms.uSun!.value.copy(dir);
      material.uniforms.uSunStrength!.value = strength;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      normalTex.dispose();
      depthTex.dispose();
      sheet.geometry.dispose();
      (sheet.material as THREE.Material).dispose();
    }
  };
}

/** No relief in this build (the synthetic data set ships none): a plain chart grid. */
function flatRelief(world: World): Relief {
  const size = Math.max(world.widthKm, world.heightKm);
  const grid = new THREE.GridHelper(size * 1.2, 24, 0x1d4a66, 0x0f2233);
  return { object: grid, heightAt: () => 0, setSun() {}, dispose: () => grid.geometry.dispose() };
}

// ---------------------------------------------------------------- shared data textures

export type DataTextures = { grid: THREE.DataTexture; state: THREE.DataTexture; coarse: THREE.DataTexture; blocks: number; dispose(): void };
export const BLOCK = 13; // weeks per block of the zoomed-out record: a quarter

export function buildDataTextures(grids: Grids, nPoints: number, nWeeks: number): DataTextures {
  const grid = byteTexture(grids.grid, nWeeks, nPoints, THREE.RedFormat, THREE.NearestFilter);
  const state = byteTexture(grids.state, nWeeks, nPoints, THREE.RedFormat, THREE.NearestFilter);
  // When a ribbon is far away a week is smaller than a pixel. Sampling single
  // weeks would then show noise, so the far view uses quarters: the share of
  // each class among that quarter's samples, and how many weeks had a sample.
  const blocks = Math.ceil(nWeeks / BLOCK);
  const coarse = new Uint8Array(blocks * nPoints * 4);
  for (let p = 0; p < nPoints; p++) {
    for (let b = 0; b < blocks; b++) {
      const counts = [0, 0, 0, 0];
      let weeks = 0;
      for (let w = b * BLOCK; w < Math.min(nWeeks, (b + 1) * BLOCK); w++) {
        weeks++;
        const g = grids.grid[p * nWeeks + w]!;
        if (g !== 0) counts[g & 3]!++;
      }
      const n = counts[1]! + counts[2]! + counts[3]!;
      const k = (p * blocks + b) * 4;
      if (n > 0) {
        coarse[k] = Math.round((255 * counts[1]!) / n);
        coarse[k + 1] = Math.round((255 * counts[2]!) / n);
        coarse[k + 2] = Math.round((255 * counts[3]!) / n);
      }
      coarse[k + 3] = Math.round((255 * (n + counts[0]!)) / weeks);
    }
  }
  const coarseTex = byteTexture(coarse, blocks, nPoints, THREE.RGBAFormat, THREE.NearestFilter);
  return { grid, state, coarse: coarseTex, blocks, dispose() { grid.dispose(); state.dispose(); coarseTex.dispose(); } };
}

// ---------------------------------------------------------------- the record of each point

export const WALL_HEIGHT_KM = 9; // the whole record, however many years it holds

const RIBBON_VERT = /* glsl */ `
attribute vec3 aBase;
attribute float aRow;
uniform float uWeek;
uniform float uCell;
uniform float uWidth;
uniform float uMinPx;
uniform float uSelected;
uniform vec2 uViewport;
varying float vAge;
varying float vRow;
varying float vAcross;
void main() {
  float sel = step(abs(aRow - uSelected), 0.5);
  vec3 toCam = cameraPosition - aBase;
  toCam.y = 0.0;
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
  float width = uWidth * mix(1.0, 2.4, sel);
  vec4 c0 = projectionMatrix * viewMatrix * vec4(aBase, 1.0);
  vec4 c1 = projectionMatrix * viewMatrix * vec4(aBase + right * width, 1.0);
  float px = length((c1.xy / c1.w - c0.xy / c0.w) * uViewport * 0.5);
  float grow = max(1.0, mix(uMinPx, uMinPx * 2.0, sel) / max(px, 1e-4));
  float tall = (uWeek + 1.0) * uCell;
  vec3 p = aBase + right * (position.x * width * grow) + vec3(0.0, position.y * tall, 0.0);
  vAge = position.y * (uWeek + 1.0);
  vRow = aRow;
  vAcross = position.x * 2.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const RIBBON_FRAG = /* glsl */ `
uniform sampler2D uGrid;
uniform sampler2D uCoarse;
uniform float uWeek;
uniform float uOpacity;
uniform float uSelected;
uniform float uBlock;
uniform vec2 uEras;
uniform vec3 uC1;
uniform vec3 uC2;
uniform vec3 uC3;
varying float vAge;
varying float vRow;
varying float vAcross;

void main() {
  // The cell on the ground is the week on screen; each cell above it is a week earlier.
  float weekF = uWeek - vAge;
  if (weekF < 0.0) discard;
  int week = int(floor(weekF));
  int row = int(vRow + 0.5);
  float sel = step(abs(vRow - uSelected), 0.5);
  float anySel = step(0.0, uSelected);

  // Near: one cell per week, exactly as published.
  int g = int(texelFetch(uGrid, ivec2(week, row), 0).r * 255.0 + 0.5);
  int cls = g - (g / 4) * 4;
  vec3 fine = cls == 1 ? uC1 : cls == 2 ? uC2 : cls == 3 ? uC3 : vec3(0.30, 0.36, 0.44);
  float fineA = g == 0 ? 0.05 : 1.0;
  float inCell = fract(weekF);
  fineA *= smoothstep(0.0, 0.10, inCell) * smoothstep(1.0, 0.90, inCell) * 0.92 + 0.08;

  // Far: one cell per quarter, coloured by the shares of its samples.
  vec4 q = texelFetch(uCoarse, ivec2(week / int(uBlock), row), 0);
  float qn = q.r + q.g + q.b;
  vec3 coarse = qn > 0.0 ? (uC1 * q.r + uC2 * q.g + uC3 * q.b) / qn : vec3(0.30, 0.36, 0.44);
  float coarseA = qn > 0.0 ? mix(0.38, 1.0, clamp(q.a * 2.5, 0.0, 1.0)) : 0.05;

  float cellsPerPixel = fwidth(vAge);
  float far = smoothstep(0.45, 1.4, cellsPerPixel);
  vec3 col = mix(fine, coarse, far);
  float alpha = mix(fineA, coarseA, far);

  // Where the laboratory method changed, a line across every ribbon.
  float eraDist = min(abs(weekF - uEras.x), abs(weekF - uEras.y));
  float era = 1.0 - smoothstep(0.0, max(1.2, cellsPerPixel * 1.5), eraDist);
  col = mix(col, vec3(1.0, 1.0, 0.85), era * 0.9);
  alpha = max(alpha, era * 0.85);

  // Light falls off toward the edges of a ribbon, and unselected ribbons step back.
  col *= mix(1.0, 0.55, vAcross * vAcross);
  float focus = mix(1.0, mix(0.22, 1.0, sel), anySel);
  gl_FragColor = vec4(col, alpha * uOpacity * focus);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export type Layer = { object: THREE.Object3D; material: THREE.ShaderMaterial; sort(camera: THREE.Vector3): void; dispose(): void };

export function buildRibbons(bases: (THREE.Vector3 | null)[], data: DataTextures, nWeeks: number, eraWeeks: [number, number]): Layer {
  const rows = bases.map((b, i) => (b ? i : -1)).filter((i) => i >= 0);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const aBase = new THREE.InstancedBufferAttribute(new Float32Array(rows.length * 3), 3);
  const aRow = new THREE.InstancedBufferAttribute(new Float32Array(rows.length), 1);
  aBase.setUsage(THREE.DynamicDrawUsage);
  aRow.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("aBase", aBase);
  geometry.setAttribute("aRow", aRow);
  geometry.instanceCount = rows.length;

  const material = new THREE.ShaderMaterial({
    vertexShader: RIBBON_VERT,
    fragmentShader: RIBBON_FRAG,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uGrid: { value: data.grid },
      uCoarse: { value: data.coarse },
      uWeek: { value: nWeeks - 1 },
      uCell: { value: WALL_HEIGHT_KM / nWeeks },
      uWidth: { value: 0.22 },
      uMinPx: { value: 5 },
      uOpacity: { value: 1 },
      uSelected: { value: -1 },
      uBlock: { value: BLOCK },
      uEras: { value: new THREE.Vector2(eraWeeks[0], eraWeeks[1]) },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uC1: { value: COLORS.cls1 },
      uC2: { value: COLORS.cls2 },
      uC3: { value: COLORS.cls3 }
    }
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;

  const order = [...rows];
  const write = () => {
    order.forEach((row, k) => {
      const b = bases[row]!;
      aBase.setXYZ(k, b.x, b.y, b.z);
      aRow.setX(k, row);
    });
    aBase.needsUpdate = true;
    aRow.needsUpdate = true;
  };
  write();
  return {
    object: mesh,
    material,
    // Ribbons are translucent, so they are drawn from the farthest to the nearest.
    sort(camera) {
      order.sort((a, b) => bases[b]!.distanceToSquared(camera) - bases[a]!.distanceToSquared(camera));
      write();
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    }
  };
}

// ---------------------------------------------------------------- the marker of each point

const BEACON_VERT = /* glsl */ `
attribute vec3 aBase;
attribute float aRow;
attribute vec2 aKind;        // x: 1 when the point is not a beach site, y: 1 when complementary
uniform sampler2D uState;
uniform sampler2D uGrid;
uniform float uWeek;
uniform float uSize;
uniform float uSelected;
uniform float uHover;
uniform float uPlaying;
uniform vec2 uViewport;
varying vec2 vP;
varying float vStatus;
varying float vAge;
varying vec2 vKind;
varying float vSel;
varying float vFlash;
void main() {
  int week = int(floor(uWeek));
  int row = int(aRow + 0.5);
  int s = int(texelFetch(uState, ivec2(week, row), 0).r * 255.0 + 0.5);
  float age = float(s / 4);
  vStatus = age > ${STALE_WEEKS.toFixed(1)} ? 0.0 : float(s - (s / 4) * 4);
  vAge = age;
  vKind = aKind;
  vSel = step(abs(aRow - uSelected), 0.5);
  float hov = step(abs(aRow - uHover), 0.5);
  // A marker lights up in the week a sample lands, and only while time is moving.
  float sampled = step(0.5, texelFetch(uGrid, ivec2(week, row), 0).r * 255.0);
  vFlash = sampled * (1.0 - fract(uWeek)) * uPlaying;
  vP = position.xy * 2.0;
  vec4 c = projectionMatrix * viewMatrix * vec4(aBase, 1.0);
  float size = uSize * (1.0 + 0.55 * vSel + 0.25 * hov + 0.35 * vFlash);
  // The quad is 1.25 × size pixels from its centre to each edge; one unit of vP * 1.25 is one marker size in pixels.
  c.xy += position.xy * 2.0 * (size * 1.25) * 2.0 / uViewport * c.w;
  gl_Position = c;
}`;

const BEACON_FRAG = /* glsl */ `
uniform vec3 uOk;
uniform vec3 uBad;
uniform vec3 uNone;
varying vec2 vP;
varying float vStatus;
varying float vAge;
varying vec2 vKind;
varying float vSel;
varying float vFlash;

void main() {
  vec2 p = vP * 1.25;
  float r = length(p);
  float circle = r - 0.62;
  float diamond = abs(p.x) + abs(p.y) - 0.84;
  // Shape carries the status, so colour is never the only signal.
  float d = vStatus > 1.5 && vStatus < 2.5 ? diamond : circle;
  vec3 col = vStatus < 0.5 ? uNone : vStatus < 1.5 ? uOk : vStatus < 2.5 ? uBad : uNone;
  float aa = fwidth(d) + 1e-4;

  // Open shapes: no status in force, an indeterminate status, or a complementary point.
  float open = max(step(vStatus, 0.5), max(step(2.5, vStatus), vKind.y));
  float body = 1.0 - smoothstep(-aa, aa, d);
  float rim = 1.0 - smoothstep(-aa, aa, abs(d + 0.11) - 0.11);
  float dash = vKind.y > 0.5 ? step(0.42, fract(atan(p.y, p.x) / 6.2832 * 7.0)) : 1.0;
  // A pip in the middle marks a point at a river mouth, a lagoon or a drain:
  // cut out of a filled shape, lit inside an open one.
  float pip = (1.0 - smoothstep(0.20 - aa, 0.20 + aa, r)) * vKind.x;
  float lit = open > 0.5 ? max(rim * dash, pip) : body * (1.0 - pip);
  // A dark backing keeps the marker readable over a bright record.
  float backing = 1.0 - smoothstep(0.0, 0.16, d);
  float halo = (1.0 - smoothstep(0.0, aa * 1.5, abs(r - 1.02) - 0.045)) * vSel;

  float stale = clamp((vAge - 4.0) / 4.0, 0.0, 1.0);
  vec3 glow = col * mix(1.0, 0.6, stale) + vec3(1.0) * vFlash * 0.9;
  vec3 rgb = mix(vec3(0.01, 0.02, 0.035), glow, lit);
  rgb = mix(rgb, vec3(1.0), halo);
  float alpha = max(max(lit, backing * 0.85), halo);
  if (alpha < 0.01) discard;
  gl_FragColor = vec4(rgb, alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function buildBeacons(tops: (THREE.Vector3 | null)[], grounds: (THREE.Vector3 | null)[], kinds: [number, number][], data: DataTextures, nWeeks: number): Layer {
  const rows = tops.map((b, i) => (b ? i : -1)).filter((i) => i >= 0);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  const aBase = new THREE.InstancedBufferAttribute(new Float32Array(rows.length * 3), 3);
  const aRow = new THREE.InstancedBufferAttribute(new Float32Array(rows.length), 1);
  const aKind = new THREE.InstancedBufferAttribute(new Float32Array(rows.length * 2), 2);
  geometry.setAttribute("aBase", aBase);
  geometry.setAttribute("aRow", aRow);
  geometry.setAttribute("aKind", aKind);
  geometry.instanceCount = rows.length;

  const material = new THREE.ShaderMaterial({
    vertexShader: BEACON_VERT,
    fragmentShader: BEACON_FRAG,
    transparent: true,
    depthWrite: false,
    uniforms: {
      uState: { value: data.state },
      uGrid: { value: data.grid },
      uWeek: { value: nWeeks - 1 },
      uSize: { value: 9 },
      uSelected: { value: -1 },
      uHover: { value: -1 },
      uPlaying: { value: 0 },
      uViewport: { value: new THREE.Vector2(1, 1) },
      uOk: { value: COLORS.cls1 },
      uBad: { value: COLORS.cls3 },
      uNone: { value: COLORS.none }
    }
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;

  // A thin stem ties each marker to its place on the ground.
  const stemPos = new Float32Array(rows.length * 6);
  rows.forEach((row, k) => {
    const g = grounds[row]!;
    const t = tops[row]!;
    stemPos.set([g.x, g.y, g.z, t.x, t.y, t.z], k * 6);
  });
  const stemGeo = new THREE.BufferGeometry();
  stemGeo.setAttribute("position", new THREE.BufferAttribute(stemPos, 3));
  const stemMat = new THREE.LineBasicMaterial({ color: 0x9fd4ee, transparent: true, opacity: 0.55, depthWrite: false });
  const stems = new THREE.LineSegments(stemGeo, stemMat);
  stems.frustumCulled = false;
  stems.renderOrder = 3;

  const order = [...rows];
  const write = () => {
    order.forEach((row, k) => {
      const b = tops[row]!;
      aBase.setXYZ(k, b.x, b.y, b.z);
      aRow.setX(k, row);
      aKind.setXY(k, kinds[row]![0], kinds[row]![1]);
    });
    aBase.needsUpdate = true;
    aRow.needsUpdate = true;
    aKind.needsUpdate = true;
  };
  write();
  const group = new THREE.Group();
  group.add(stems, mesh);
  return {
    object: group,
    material,
    sort(camera) {
      order.sort((a, b) => tops[b]!.distanceToSquared(camera) - tops[a]!.distanceToSquared(camera));
      write();
    },
    dispose() {
      geometry.dispose();
      material.dispose();
      stemGeo.dispose();
      stemMat.dispose();
    }
  };
}

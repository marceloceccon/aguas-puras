// The 3D scene. One imperative module: a camera, three layers, and a loop that
// draws only when something changed.
//
// Rule of the scene: data elements move only with data. The camera and the
// light may move; nothing is animated for atmosphere, and nothing drawn here
// implies a cause.

import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import type { Bounds } from "@/components/Map2D.tsx";
import type { Grids, Terrain } from "@/lib/client-data.ts";
import { dayUtc } from "@/lib/format.ts";
import type { Meta, Point } from "@/lib/types.ts";
import { ERA_STARTS, weekOfDay, weekStartDay } from "@/lib/weeks.ts";
import { makeWorld, staggerLevels, sunPosition, sunVector } from "./geo.ts";
import { buildBeacons, buildDataTextures, buildRelief, buildRibbons, COLORS, WALL_HEIGHT_KM } from "./layers.ts";

export type SceneData = { meta: Meta; points: Point[]; grids: Grids; terrain: Terrain | null; bounds: Bounds };
export type SceneCallbacks = { onPick(id: string | null): void; onHover(id: string | null, x: number, y: number): void; onCompass(deg: number): void };
export type SceneOptions = { quality: "auto" | "low" | "high"; reducedMotion: boolean };
export type SceneHandle = {
  setWeek(week: number): void;
  setSelected(id: string | null, fly: boolean): void;
  setWall(on: boolean): void;
  flyHome(): void;
  playOpening(seconds: number, landOn: string | null): void;
  dispose(): void;
};

type Pose = { target: THREE.Vector3; radius: number; polar: number; azimuth: number };
type Tween = { from: Pose; to: Pose; start: number; seconds: number; then?: () => void };

const ease = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function createScene(canvas: HTMLCanvasElement, data: SceneData, cb: SceneCallbacks, opts: SceneOptions): SceneHandle {
  const { meta, points, grids, terrain, bounds } = data;
  const nWeeks = meta.counts.weeks;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  const gl = renderer.getContext();
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const gpu = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : "";
  const software = /swiftshader|llvmpipe|software/i.test(gpu);
  const high = opts.quality === "high" || (opts.quality === "auto" && !software);
  const pixelRatio = Math.min(window.devicePixelRatio || 1, high ? 2 : 1);
  renderer.setPixelRatio(pixelRatio);
  renderer.setClearColor(COLORS.bg, 1);
  // No tone mapping: a colour on screen is the palette colour that the legend
  // names. A film curve would bend the data colours toward white.
  renderer.toneMapping = THREE.NoToneMapping;

  const scene = new THREE.Scene();
  // The background belongs to the scene, not to the renderer's clear colour:
  // a scene background is converted for whichever target is being drawn, while
  // a clear colour left over from the last pass to the screen was written into
  // the bloom path's linear target and came out encoded twice, a grey-blue haze.
  scene.background = new THREE.Color(COLORS.bg);
  const camera = new THREE.PerspectiveCamera(36, 1, 0.3, 900);
  const world = makeWorld(bounds);
  const relief = buildRelief(terrain, world, high ? 2 : 4);
  scene.add(relief.object);

  // Where each point stands, and where its marker floats.
  const xz = points.map((p) => (p.lat === null || p.lon === null ? null : world.toWorld(p.lat, p.lon)));
  const levels = staggerLevels(xz, 0.45, 5);
  const grounds = xz.map((c) => (c ? new THREE.Vector3(c[0], relief.heightAt(c[0], c[1]) + 0.02, c[1]) : null));
  const tops = grounds.map((g, i) => (g ? new THREE.Vector3(g.x, g.y + 0.42 + 0.34 * levels[i]!, g.z) : null));
  const kinds = points.map((p): [number, number] => [p.cls === "praia" ? 0 : 1, p.listed === "complementar" ? 1 : 0]);
  const rowOf = new Map(points.map((p, i) => [p.id, i]));

  const textures = buildDataTextures(grids, points.length, nWeeks);
  const eras: [number, number] = [weekOfDay(meta.week0, ERA_STARTS[0]!), weekOfDay(meta.week0, ERA_STARTS[1]!)];
  const ribbons = buildRibbons(grounds, textures, nWeeks, eras);
  const beacons = buildBeacons(tops, grounds, kinds, textures, nWeeks);
  scene.add(ribbons.object, beacons.object);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 4;
  controls.maxDistance = 260;
  controls.maxPolarAngle = THREE.MathUtils.degToRad(84);
  controls.zoomToCursor = true;

  let composer: EffectComposer | null = null;
  let bloom: UnrealBloomPass | null = null;
  if (high) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.5, 0.55, 0.8);
    composer.addPass(bloom);
    composer.addPass(new OutputPass());
  }

  // ---- state
  let week = nWeeks - 1;
  let lastWeekChange = -1e9;
  let selected = -1;
  let hover = -1;
  let wallTarget = 1;
  let wall = 1;
  let dirty = true;
  let disposed = false;
  let tween: Tween | null = null;
  let pointer: { x: number; y: number } | null = null;
  let pointerMoved = false;
  let down: { x: number; y: number } | null = null;
  const viewport = new THREE.Vector2(1, 1);
  const lastCam = new THREE.Vector3(1e9, 0, 0);
  const center = new THREE.Vector3(0, 0, 0);
  const sceneRadius = Math.hypot(world.widthKm, world.heightKm) / 2;

  function homePose(): Pose {
    const v = THREE.MathUtils.degToRad(camera.fov);
    const h = 2 * Math.atan(Math.tan(v / 2) * camera.aspect);
    const radius = (sceneRadius / Math.sin(Math.min(v, h) / 2)) * (camera.aspect > 1 ? 0.56 : 0.74);
    return { target: new THREE.Vector3(2.5, WALL_HEIGHT_KM * 0.3, 3), radius, polar: THREE.MathUtils.degToRad(57), azimuth: THREE.MathUtils.degToRad(28) };
  }

  function currentPose(): Pose {
    const off = camera.position.clone().sub(controls.target);
    const s = new THREE.Spherical().setFromVector3(off);
    return { target: controls.target.clone(), radius: s.radius, polar: s.phi, azimuth: s.theta };
  }

  function applyPose(p: Pose): void {
    camera.position.setFromSphericalCoords(p.radius, p.polar, p.azimuth).add(p.target);
    controls.target.copy(p.target);
    camera.lookAt(p.target);
    dirty = true;
  }

  function fly(to: Pose, seconds: number, then?: () => void): void {
    if (opts.reducedMotion || seconds <= 0) {
      tween = null;
      applyPose(to);
      then?.();
      return;
    }
    const from = currentPose();
    // Turn the short way round.
    let d = to.azimuth - from.azimuth;
    d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    tween = { from, to: { ...to, azimuth: from.azimuth + d }, start: performance.now(), seconds, then };
  }

  function pointPose(row: number): Pose | null {
    const g = grounds[row];
    if (!g) return null;
    const now = currentPose();
    return { target: new THREE.Vector3(g.x, 2.4, g.z), radius: 23, polar: THREE.MathUtils.degToRad(68), azimuth: now.azimuth };
  }

  // The sun of the week on screen. For the latest week it is the sun of this
  // moment; for an earlier week, nine in the morning, when most samples are taken.
  function updateSun(): void {
    const latest = Math.floor(week) >= nWeeks - 1;
    const day = weekStartDay(meta.week0, Math.floor(week));
    const when = latest ? new Date() : new Date(dayUtc(day) + 12 * 3_600_000);
    const lat = (bounds.latN + bounds.latS) / 2;
    const lon = (bounds.lonW + bounds.lonE) / 2;
    const sun = sunPosition(when, lat, lon);
    // The relief must stay legible at night, so the light never drops below a low angle.
    const v = sunVector(sun.azimuth, Math.max(14, sun.elevation));
    relief.setSun(new THREE.Vector3(v[0], v[1], v[2]), THREE.MathUtils.clamp((sun.elevation + 8) / 30, 0.3, 1));
  }

  function resize(): void {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    composer?.setSize(w, h);
    bloom?.resolution.set(w * pixelRatio, h * pixelRatio);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    viewport.set(w * pixelRatio, h * pixelRatio);
    for (const layer of [ribbons, beacons]) layer.material.uniforms.uViewport!.value.copy(viewport);
    ribbons.material.uniforms.uMinPx!.value = 4.5 * pixelRatio;
    beacons.material.uniforms.uSize!.value = 9 * pixelRatio;
    dirty = true;
  }

  const projected = new THREE.Vector3();
  function nearest(x: number, y: number): number {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    let best = -1;
    let bestD = 20 * 20;
    tops.forEach((t, i) => {
      if (!t) return;
      projected.copy(t).project(camera);
      if (projected.z > 1) return;
      const dx = (projected.x * 0.5 + 0.5) * w - x;
      const dy = (-projected.y * 0.5 + 0.5) * h - y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    return best;
  }

  function screenOf(row: number): [number, number] {
    projected.copy(tops[row]!).project(camera);
    return [(projected.x * 0.5 + 0.5) * canvas.clientWidth, (-projected.y * 0.5 + 0.5) * canvas.clientHeight];
  }

  // ---- input
  const onMove = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    pointerMoved = true;
  };
  const onDown = (e: PointerEvent) => {
    down = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: PointerEvent) => {
    if (!down) return;
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    if (moved > 6) return;
    const r = canvas.getBoundingClientRect();
    const row = nearest(e.clientX - r.left, e.clientY - r.top);
    cb.onPick(row >= 0 ? points[row]!.id : null);
  };
  const onLeave = () => {
    pointer = null;
    if (hover !== -1) {
      hover = -1;
      cb.onHover(null, 0, 0);
      dirty = true;
    }
  };
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointerleave", onLeave);
  controls.addEventListener("start", () => { tween = null; });
  controls.addEventListener("change", () => { dirty = true; });
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  resize();
  applyPose(homePose());
  updateSun();

  // ---- loop
  let raf = 0;
  let lastCompass = 1e9;
  const frame = (now: number) => {
    if (disposed) return;
    raf = requestAnimationFrame(frame);

    if (tween) {
      const t = Math.min(1, (now - tween.start) / (tween.seconds * 1000));
      const k = ease(t);
      applyPose({
        target: tween.from.target.clone().lerp(tween.to.target, k),
        radius: THREE.MathUtils.lerp(tween.from.radius, tween.to.radius, k),
        polar: THREE.MathUtils.lerp(tween.from.polar, tween.to.polar, k),
        azimuth: THREE.MathUtils.lerp(tween.from.azimuth, tween.to.azimuth, k)
      });
      if (t >= 1) {
        const then = tween.then;
        tween = null;
        then?.();
      }
    } else {
      controls.update();
    }

    if (Math.abs(wall - wallTarget) > 0.002) {
      wall += (wallTarget - wall) * (opts.reducedMotion ? 1 : 0.12);
      dirty = true;
    }
    // Markers light up when a sample lands, and only while time is moving.
    const playing = now - lastWeekChange < 180 ? 1 : 0;
    if (beacons.material.uniforms.uPlaying!.value !== playing) {
      beacons.material.uniforms.uPlaying!.value = playing;
      dirty = true;
    }

    if (pointerMoved && pointer && !down) {
      pointerMoved = false;
      const row = nearest(pointer.x, pointer.y);
      if (row !== hover) {
        hover = row;
        dirty = true;
      }
      if (row >= 0) {
        const [x, y] = screenOf(row);
        cb.onHover(points[row]!.id, x, y);
      } else {
        cb.onHover(null, 0, 0);
      }
      canvas.style.cursor = row >= 0 ? "pointer" : "grab";
    }

    if (!dirty) return;
    dirty = false;

    if (camera.position.distanceToSquared(lastCam) > 0.01) {
      lastCam.copy(camera.position);
      ribbons.sort(camera.position);
      beacons.sort(camera.position);
      const az = THREE.MathUtils.radToDeg(new THREE.Spherical().setFromVector3(camera.position.clone().sub(controls.target)).theta);
      if (Math.abs(az - lastCompass) > 0.5) {
        lastCompass = az;
        cb.onCompass(az);
      }
    }
    const ru = ribbons.material.uniforms;
    ru.uWeek!.value = week;
    ru.uSelected!.value = selected;
    // With the record switched off, only the selected point keeps its ribbon.
    ru.uOpacity!.value = selected >= 0 ? Math.max(wall, 0.999) : wall;
    ribbons.object.visible = wall > 0.01 || selected >= 0;
    const bu = beacons.material.uniforms;
    bu.uWeek!.value = week;
    bu.uSelected!.value = selected;
    bu.uHover!.value = hover;

    if (composer) composer.render();
    else renderer.render(scene, camera);
  };
  raf = requestAnimationFrame(frame);

  return {
    setWeek(w) {
      const next = Math.min(nWeeks - 1, Math.max(0, w));
      if (next === week) return;
      const crossed = Math.floor(next) !== Math.floor(week);
      week = next;
      lastWeekChange = performance.now();
      if (crossed) updateSun();
      dirty = true;
    },
    setSelected(id, flyThere) {
      const row = id === null ? -1 : (rowOf.get(id) ?? -1);
      if (row !== selected) {
        selected = row;
        dirty = true;
      }
      if (flyThere && row >= 0) {
        const pose = pointPose(row);
        if (pose) fly(pose, 1.6);
      }
    },
    setWall(on) {
      wallTarget = on ? 1 : 0;
      dirty = true;
    },
    flyHome() {
      fly(homePose(), 1.4);
    },
    // The opening: from straight above, north up, down to the home view, while
    // the caller plays the years. If a point was asked for, land on it.
    playOpening(seconds, landOn) {
      const home = homePose();
      applyPose({ target: center.clone(), radius: home.radius * 1.35, polar: THREE.MathUtils.degToRad(7), azimuth: 0 });
      fly(home, seconds, () => {
        const row = landOn ? (rowOf.get(landOn) ?? -1) : -1;
        const pose = row >= 0 ? pointPose(row) : null;
        if (pose) fly(pose, 2.2);
      });
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      controls.dispose();
      relief.dispose();
      ribbons.dispose();
      beacons.dispose();
      textures.dispose();
      composer?.dispose();
      renderer.dispose();
    }
  };
}

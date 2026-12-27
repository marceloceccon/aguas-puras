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
export type SceneOptions = {
  quality: "auto" | "low" | "high";
  reducedMotion: boolean;
  /** True when nothing is laid over the canvas, as on a phone, where the panels sit around the scene:
   *  the home view may then fill the whole frame. Asked again whenever the frame changes. */
  clear?: () => boolean;
};
export type SceneHandle = {
  setWeek(week: number): void;
  setSelected(id: string | null, fly: boolean): void;
  setWall(on: boolean): void;
  flyHome(): void;
  playOpening(seconds: number, landOn: string | null): void;
  dispose(): void;
};

type Pose = { target: THREE.Vector3; radius: number; polar: number; azimuth: number };
type Tween = { from: Pose; to: Pose; start: number; seconds: number; then?: () => void; home: boolean };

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
  let fingers = 0;
  let gesture = false; // more than one finger was down: a pinch or a two-finger drag, never a pick
  let started = false;
  let atHome = false; // the camera rests on the home view: a frame of another shape gets a home view of its own
  const viewport = new THREE.Vector2(1, 1);
  const lastCam = new THREE.Vector3(1e9, 0, 0);
  const center = new THREE.Vector3(0, 0, 0);
  const sceneRadius = Math.hypot(world.widthKm, world.heightKm) / 2;

  // What the scene is about: every point, from the ground to the top of its record. Two ends per point,
  // not the corners of a box around them all: a coast is a line, and the corners of its box are mostly sea.
  const box = (() => {
    const g = grounds.filter((v): v is THREE.Vector3 => v !== null);
    if (g.length === 0) return null;
    const xs = g.map((v) => v.x);
    const zs = g.map((v) => v.z);
    const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const ends: THREE.Vector3[] = [];
    for (const v of g) ends.push(new THREE.Vector3(v.x, 0, v.z), new THREE.Vector3(v.x, WALL_HEIGHT_KM + 0.8, v.z));
    return { ends, middle: new THREE.Vector3((x0 + x1) / 2, WALL_HEIGHT_KM * 0.3, (z0 + z1) / 2) };
  })();
  const probe = new THREE.PerspectiveCamera();
  const ndc = new THREE.Vector3();

  /** Where the points land in the frame, seen from a pose: their extent in normalised device coordinates. */
  function frameOf(pose: Pose): { x0: number; x1: number; y0: number; y1: number; behind: boolean } {
    probe.fov = camera.fov;
    probe.aspect = camera.aspect;
    probe.near = camera.near;
    probe.far = camera.far;
    probe.updateProjectionMatrix();
    probe.position.setFromSphericalCoords(pose.radius, pose.polar, pose.azimuth).add(pose.target);
    probe.lookAt(pose.target);
    probe.updateMatrixWorld();
    const out = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9, behind: false };
    for (const c of box!.ends) {
      ndc.copy(c).project(probe);
      if (ndc.z > 1 || ndc.z < -1) out.behind = true;
      out.x0 = Math.min(out.x0, ndc.x);
      out.x1 = Math.max(out.x1, ndc.x);
      out.y0 = Math.min(out.y0, ndc.y);
      out.y1 = Math.max(out.y1, ndc.y);
    }
    return out;
  }

  /** The home view for a frame nothing floats over, as on a phone: the closest pose, at the home angles,
   *  that keeps every point and the whole of its record inside the frame, centred. The wide-screen formula
   *  below frames the terrain's window instead and leaves room for the panels that float over the scene. */
  function fittedHome(polar: number, azimuth: number): Pose {
    const margin = 0.09;
    const pose: Pose = { target: box!.middle.clone(), radius: 100, polar, azimuth };
    for (let round = 0; round < 4; round++) {
      let lo = 4;
      let hi = 900;
      for (let i = 0; i < 26; i++) {
        pose.radius = (lo + hi) / 2;
        const f = frameOf(pose);
        const fits = !f.behind && f.x0 >= -1 + margin && f.x1 <= 1 - margin && f.y0 >= -1 + margin && f.y1 <= 1 - margin;
        if (fits) hi = pose.radius;
        else lo = pose.radius;
      }
      pose.radius = hi;
      // Slide the target so the points sit in the middle of the frame, then fit again: centred, they fit closer.
      const f = frameOf(pose);
      const cx = (f.x0 + f.x1) / 2;
      const cy = (f.y0 + f.y1) / 2;
      if (Math.abs(cx) < 0.01 && Math.abs(cy) < 0.01) break;
      const halfV = Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) * pose.radius;
      const right = new THREE.Vector3().setFromMatrixColumn(probe.matrixWorld, 0);
      const up = new THREE.Vector3().setFromMatrixColumn(probe.matrixWorld, 1);
      pose.target.addScaledVector(right, cx * halfV * camera.aspect).addScaledVector(up, cy * halfV);
    }
    return pose;
  }

  function homePose(): Pose {
    const polar = THREE.MathUtils.degToRad(57);
    const azimuth = THREE.MathUtils.degToRad(28);
    if (box && opts.clear?.()) {
      const pose = fittedHome(polar, azimuth);
      controls.maxDistance = Math.max(260, pose.radius * 1.4);
      return pose;
    }
    controls.maxDistance = 260;
    const v = THREE.MathUtils.degToRad(camera.fov);
    const h = 2 * Math.atan(Math.tan(v / 2) * camera.aspect);
    const radius = (sceneRadius / Math.sin(Math.min(v, h) / 2)) * (camera.aspect > 1 ? 0.56 : 0.74);
    return { target: new THREE.Vector3(2.5, WALL_HEIGHT_KM * 0.3, 3), radius, polar, azimuth };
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

  /** The same pose, with its turn written as the short way round from another turn. */
  function shortWay(to: Pose, fromAzimuth: number): Pose {
    let d = to.azimuth - fromAzimuth;
    d = ((d + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    return { ...to, azimuth: fromAzimuth + d };
  }

  function fly(to: Pose, seconds: number, then?: () => void, home = false): void {
    atHome = false;
    if (opts.reducedMotion || seconds <= 0) {
      tween = null;
      applyPose(to);
      atHome = home;
      then?.();
      return;
    }
    const from = currentPose();
    tween = { from, to: shortWay(to, from.azimuth), start: performance.now(), seconds, then, home };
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
    // A phone turned on its side, or a window dragged to another shape: the home view is made for a frame,
    // so a camera that rests on it, or is on its way to it, follows the frame. A camera the visitor has
    // moved is theirs and stays where they put it.
    if (atHome) applyPose(homePose());
    else if (tween?.home) tween.to = shortWay(homePose(), tween.from.azimuth);
    // Setting a size clears the canvas. Draw before the browser paints, or every change of size shows one
    // empty frame: on a phone the scene's box changes size whenever a panel under it opens or closes.
    if (started) draw();
  }

  const projected = new THREE.Vector3();
  function nearest(x: number, y: number, reach = 20): number {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    let best = -1;
    let bestD = reach * reach;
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
  // A finger has no hover: it would leave a label behind after every drag.
  const onMove = (e: PointerEvent) => {
    if (e.pointerType === "touch") return;
    const r = canvas.getBoundingClientRect();
    pointer = { x: e.clientX - r.left, y: e.clientY - r.top };
    pointerMoved = true;
  };
  const onDown = (e: PointerEvent) => {
    fingers++;
    if (fingers > 1) gesture = true;
    down = { x: e.clientX, y: e.clientY };
  };
  const onUp = (e: PointerEvent) => {
    fingers = Math.max(0, fingers - 1);
    const wasGesture = gesture;
    if (fingers === 0) gesture = false;
    if (!down || wasGesture) {
      if (fingers === 0) down = null;
      return;
    }
    const touch = e.pointerType === "touch";
    const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
    down = null;
    // A fingertip is wider than a cursor and less steady: a tap may wander further and may land further off.
    if (moved > (touch ? 10 : 6)) return;
    const r = canvas.getBoundingClientRect();
    const row = nearest(e.clientX - r.left, e.clientY - r.top, touch ? 28 : 20);
    cb.onPick(row >= 0 ? points[row]!.id : null);
  };
  const onCancel = () => {
    fingers = 0;
    gesture = false;
    down = null;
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
  canvas.addEventListener("pointercancel", onCancel);
  // A phone takes the graphics context away from a page in the background and gives it back later. The scene
  // draws only when something changed, so coming back has to count as a change or the canvas stays empty.
  const onRestored = () => { resize(); dirty = true; };
  const onVisible = () => { if (!document.hidden) dirty = true; };
  canvas.addEventListener("webglcontextrestored", onRestored);
  document.addEventListener("visibilitychange", onVisible);
  controls.addEventListener("start", () => { tween = null; atHome = false; });
  controls.addEventListener("change", () => { dirty = true; });
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  resize();
  applyPose(homePose());
  atHome = true;
  updateSun();
  started = true;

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
        atHome = tween.home;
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

    if (dirty) draw();
  };

  function draw(): void {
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
  }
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
      fly(homePose(), 1.4, undefined, true);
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
      }, true);
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("pointercancel", onCancel);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      document.removeEventListener("visibilitychange", onVisible);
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

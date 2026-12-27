"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { withBase } from "@/lib/base.ts";
import type { Point, StatusName } from "@/lib/types.ts";
import { Mark } from "./StatusMark.tsx";

export type Bounds = { latN: number; latS: number; lonW: number; lonE: number };
export type PointState = { status: StatusName | "none"; age: number };

const VW = 720;

/** The same information as the 3D scene on a flat map: works without WebGL,
 *  with a keyboard, and on a slow phone. Markers keep their size on screen
 *  when the map is zoomed, so neighbours 100 m apart can be told apart.
 *
 *  `coveredBottom` is how much of the map's own box, at its foot, lies under
 *  the time bar. On a wide screen the bar floats over the map; on a phone it
 *  sits below it and covers nothing. */
export function Map2D({ points, bounds, relief, states, selected, onSelect, onHover, coveredBottom = 84 }: {
  points: Point[]; bounds: Bounds; relief: boolean; states: PointState[]; selected: string | null;
  onSelect: (id: string | null) => void; onHover?: (id: string | null, x: number, y: number) => void; coveredBottom?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setView] = useState({ k: 1, x: 0, y: 0 });
  const drag = useRef<{ id: number; x: number; y: number; x0: number; y0: number; moved: boolean } | null>(null);
  const pinch = useRef<Map<number, { x: number; y: number }>>(new Map());
  const gesture = useRef(false); // more than one finger was down: a pinch, never a pick
  const picked = useRef(0);

  const midLat = ((bounds.latN + bounds.latS) / 2) * (Math.PI / 180);
  const VH = Math.round((VW * ((bounds.latN - bounds.latS) * 110.57)) / ((bounds.lonE - bounds.lonW) * 111.32 * Math.cos(midLat)));
  // Fit the map in the part of the box that nothing covers.
  const usableH = Math.max(80, size.h - coveredBottom);
  const fit = Math.min(size.w / VW, usableH / VH);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const xy = useMemo(
    () => points.map((p) => (p.lat === null || p.lon === null ? null : { x: ((p.lon - bounds.lonW) / (bounds.lonE - bounds.lonW)) * VW, y: ((bounds.latN - p.lat) / (bounds.latN - bounds.latS)) * VH })),
    [points, bounds, VH]
  );

  function zoomAt(cx: number, cy: number, factor: number) {
    setView((v) => {
      const k = Math.min(40, Math.max(1, v.k * factor));
      const f = k / v.k;
      return { k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
    });
  }

  const ox = (size.w - VW * fit) / 2;
  const oy = (usableH - VH * fit) / 2;
  const r = 6.5 / (fit * view.k);

  /** The point drawn nearest to a place on the screen, within reach. A press is answered by the nearest mark and
   *  not by whichever mark happens to be drawn on top: where marks crowd, on a small map, the two differ, and a
   *  finger needs a wider reach than a mark is wide. */
  function pickAt(clientX: number, clientY: number, reach: number): string | null {
    const box = ref.current?.getBoundingClientRect();
    if (!box) return null;
    let best: string | null = null;
    let bestD = reach * reach;
    xy.forEach((c, i) => {
      if (!c) return;
      const dx = box.left + ox + view.x + c.x * fit * view.k - clientX;
      const dy = box.top + oy + view.y + c.y * fit * view.k - clientY;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = points[i]!.id;
      }
    });
    return best;
  }

  return (
    <div
      ref={ref}
      className="map2d"
      onWheel={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        zoomAt(e.clientX - rect.left - ox, e.clientY - rect.top - oy, e.deltaY < 0 ? 1.25 : 0.8);
      }}
      onPointerDown={(e) => {
        (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        pinch.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch.current.size > 1) gesture.current = true;
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, moved: false };
      }}
      onPointerMove={(e) => {
        const pts = pinch.current;
        if (pts.has(e.pointerId) && pts.size === 2) {
          const before = [...pts.values()];
          pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const after = [...pts.values()];
          const d0 = Math.hypot(before[0]!.x - before[1]!.x, before[0]!.y - before[1]!.y);
          const d1 = Math.hypot(after[0]!.x - after[1]!.x, after[0]!.y - after[1]!.y);
          const rect = e.currentTarget.getBoundingClientRect();
          if (d0 > 0) zoomAt((after[0]!.x + after[1]!.x) / 2 - rect.left - ox, (after[0]!.y + after[1]!.y) / 2 - rect.top - oy, d1 / d0);
          return;
        }
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        // Measured from where the press began: a slow pan is still a pan, and a finger trembles more than a mouse.
        if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > (e.pointerType === "touch" ? 10 : 3)) d.moved = true;
        d.x = e.clientX;
        d.y = e.clientY;
        setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      }}
      onPointerUp={(e) => {
        pinch.current.delete(e.pointerId);
        const d = drag.current;
        if (d && d.id === e.pointerId && !d.moved && !gesture.current) {
          picked.current = performance.now();
          onSelect(pickAt(e.clientX, e.clientY, e.pointerType === "touch" ? 24 : 15));
        }
        if (pinch.current.size === 0) gesture.current = false;
        drag.current = null;
      }}
      onPointerCancel={(e) => {
        pinch.current.delete(e.pointerId);
        if (pinch.current.size === 0) gesture.current = false;
        drag.current = null;
      }}
    >
      <div className="inner" style={{ left: ox, top: oy, width: VW * fit, height: VH * fit, transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
        {relief ? <img src={withBase("/data/terrain/relief.png")} alt="" draggable={false} /> : <div style={{ width: "100%", height: "100%", background: "#07101c", border: "1px solid var(--line)" }} />}
        <svg viewBox={`0 0 ${VW} ${VH}`} role="group" aria-label="Mapa dos pontos de coleta">
          {points.map((p, i) => {
            const c = xy[i];
            if (!c) return null;
            const st = states[i] ?? { status: "none" as const, age: 0 };
            return (
              <g
                key={p.id}
                data-point={p.id}
                transform={`translate(${c.x} ${c.y})`}
                style={{ cursor: "pointer" }}
                tabIndex={0}
                role="button"
                aria-label={`${p.label}, ${p.beach}`}
                // A press has already been answered above, by the nearest mark. This is for an activation that
                // comes without a press, as a screen reader's does.
                onClick={() => performance.now() - picked.current > 700 && onSelect(p.id)}
                onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onSelect(p.id)}
                onPointerEnter={(e) => onHover?.(p.id, e.clientX, e.clientY)}
                onPointerLeave={() => onHover?.(null, 0, 0)}
              >
                <circle r={r * 2.2} fill="transparent" />
                <Mark status={st.status} cls={p.cls} listed={p.listed} r={r} selected={selected === p.id} dim={st.status === "none" ? 0.5 : st.age > 8 ? 0.6 : 1} />
              </g>
            );
          })}
        </svg>
      </div>
      <div className="mapzoom" onPointerDown={(e) => e.stopPropagation()}>
        <button className="btn small" aria-label="Aproximar" onClick={() => zoomAt((VW * fit) / 2, (VH * fit) / 2, 1.5)}>+</button>
        <button className="btn small" aria-label="Afastar" onClick={() => zoomAt((VW * fit) / 2, (VH * fit) / 2, 1 / 1.5)}>−</button>
        <button className="btn small" aria-label="Ver tudo" onClick={() => setView({ k: 1, x: 0, y: 0 })}>⤢</button>
      </div>
    </div>
  );
}

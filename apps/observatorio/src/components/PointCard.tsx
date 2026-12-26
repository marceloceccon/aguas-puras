"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import type { Grids } from "@/lib/client-data.ts";
import { classNote, COMPLEMENTAR_NOTE, countText, dateShort, dayUtc, int, LIMIT, pointTitle, share } from "@/lib/format.ts";
import { CLASS_COLOR, EMPTY_COLOR, STRIP_COLS } from "@/lib/strip.ts";
import type { Meta, Point } from "@/lib/types.ts";
import { gridCell, STALE_WEEKS, weekStartDay } from "@/lib/weeks.ts";
import { AgeClock } from "./AgeClock.tsx";
import type { PointState } from "./Map2D.tsx";
import { StatusBadge } from "./StatusMark.tsx";

/** The point's whole record drawn from the same grid the scene uses, with the week on screen outlined. */
function StripCanvas({ meta, grids, index, week }: { meta: Meta; grids: Grids; index: number; week: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const first = Number(meta.counts.first_day.slice(0, 4));
  const last = Number(meta.counts.last_day.slice(0, 4));
  const years = last - first + 1;
  const cell = 6;
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const ctx = cv.getContext("2d")!;
    ctx.fillStyle = EMPTY_COLOR;
    ctx.fillRect(0, 0, cv.width, cv.height);
    const nWeeks = meta.counts.weeks;
    let mark: [number, number] | null = null;
    for (let w = 0; w < nWeeks; w++) {
      const day = weekStartDay(meta.week0, w);
      const year = Number(day.slice(0, 4));
      const col = Math.min(STRIP_COLS - 1, Math.floor((dayUtc(day) - Date.UTC(year, 0, 1)) / (7 * 86_400_000)));
      const x = col * cell;
      const y = (year - first) * cell;
      if (w === week) mark = [x, y];
      const { cls } = gridCell(grids.grid[index * nWeeks + w]!);
      const sampled = grids.grid[index * nWeeks + w] !== 0;
      if (!sampled || year < first) continue;
      ctx.fillStyle = CLASS_COLOR[cls]!;
      ctx.fillRect(x, y, cell - 1, cell - 1);
    }
    if (mark) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(mark[0] - 1, mark[1] - 1, cell + 1, cell + 1);
    }
  }, [meta, grids, index, week, first]);
  return <canvas ref={ref} className="strip" width={STRIP_COLS * cell} height={years * cell} role="img" aria-label="Registro do ponto: uma linha por ano, uma célula por semana" />;
}

export function PointCard({ meta, point, index, grids, week, state, onClose }: { meta: Meta; point: Point; index: number; grids: Grids | null; week: number; state: PointState; onClose: () => void }) {
  const latestWeek = meta.counts.weeks - 1;
  const live = week >= latestWeek;
  const note = point.listed === "complementar" ? COMPLEMENTAR_NOTE : classNote(point);
  const cell = grids ? gridCell(grids.grid[index * meta.counts.weeks + week]!) : null;
  const sampledThisWeek = grids ? grids.grid[index * meta.counts.weeks + week] !== 0 : false;
  const value = grids ? grids.value[index * meta.counts.weeks + week]! : 0;
  return (
    <section className="glass pointcard" aria-live="polite">
      <div style={{ display: "flex", justifyContent: "space-between", gap: "0.6rem" }}>
        <p className="eyebrow" style={{ margin: 0 }}>Ponto de coleta</p>
        <button className="btn small" onClick={onClose} aria-label="Fechar">×</button>
      </div>
      <h2>{pointTitle(point)}</h2>
      <p className="muted" style={{ fontSize: "0.84rem", margin: "0 0 0.5rem" }}>IMA-SC: “{point.location}”</p>
      {note && <p className="notice" style={{ fontSize: "0.82rem", margin: "0 0 0.6rem" }}>{note}</p>}
      <div className="row">
        <span>Condição oficial{live ? "" : ` em ${dateShort(weekStartDay(meta.week0, week))}`}</span>
        {state.status === "none" && state.age > STALE_WEEKS ? <span className="muted">sem coleta recente</span> : <StatusBadge status={state.status} />}
      </div>
      {live ? (
        <>
          <div className="row">
            <span>Última coleta</span>
            <span className="num">{countText(point.latest.raw)} <span className="dim">E. coli/100 mL</span></span>
          </div>
          <p style={{ fontSize: "0.84rem", margin: "0.4rem 0 0" }}><AgeClock day={point.latest.day} time={point.latest.time} /></p>
        </>
      ) : (
        <div className="row">
          <span>Coleta nesta semana</span>
          <span className="num">{sampledThisWeek && cell ? `${cell.censored ? "≈ " : ""}${int(value)} E. coli/100 mL` : `sem coleta (condição com ${state.age} sem.)`}</span>
        </div>
      )}
      {grids && <StripCanvas meta={meta} grids={grids} index={index} week={week} />}
      <div className="row">
        <span>Acima de {int(LIMIT)}</span>
        <span className="num">{share(point.gt800, point.n)}</span>
      </div>
      <div className="row">
        <span>Após condição PRÓPRIA</span>
        <span className="num">{share(point.after_fit.gt800, point.after_fit.n)}</span>
      </div>
      <p style={{ margin: "0.7rem 0 0" }}>
        <Link className="btn" href={`/ponto/${point.id}/`}>Abrir o registro completo →</Link>
      </p>
    </section>
  );
}

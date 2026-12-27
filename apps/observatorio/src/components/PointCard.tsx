"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Grids } from "@/lib/client-data.ts";
import { classNote, classTag, COMPLEMENTAR_NOTE, countText, dateShort, dayUtc, int, LIMIT, pointTitle, share } from "@/lib/format.ts";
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

/** One point, beside the scene. On a wide screen the whole card shows. On a phone the card sits under the scene
 *  and starts short (the official status, the latest sample and its age, the way to the full record) so the scene
 *  keeps most of the screen; "Mais" opens the rest. The parts marked `extra` are the rest. */
export function PointCard({ meta, point, index, grids, week, state, onClose }: { meta: Meta; point: Point; index: number; grids: Grids | null; week: number; state: PointState; onClose: () => void }) {
  const [more, setMore] = useState(false);
  useEffect(() => setMore(false), [point.id]);
  const latestWeek = meta.counts.weeks - 1;
  const live = week >= latestWeek;
  const note = point.listed === "complementar" ? COMPLEMENTAR_NOTE : classNote(point);
  const tag = classTag(point);
  const cell = grids ? gridCell(grids.grid[index * meta.counts.weeks + week]!) : null;
  const sampledThisWeek = grids ? grids.grid[index * meta.counts.weeks + week] !== 0 : false;
  const value = grids ? grids.value[index * meta.counts.weeks + week]! : 0;
  const weekDay = dateShort(weekStartDay(meta.week0, week));
  const status = state.status === "none" && state.age > STALE_WEEKS ? <span className="muted">sem coleta recente</span> : <StatusBadge status={state.status} />;
  const weekValue = sampledThisWeek && cell ? `${cell.censored ? "≈ " : ""}${int(value)}` : null;
  return (
    <section className="glass pointcard point" data-more={more ? "1" : "0"} aria-live="polite">
      <div className="pc-head">
        <div>
          <p className="eyebrow">Ponto de coleta</p>
          <h2>{pointTitle(point)}</h2>
        </div>
        <button className="btn small close" onClick={onClose} aria-label="Fechar">×</button>
      </div>

      <div className="compact-only">
        <div className="pc-line">
          <span className="pc-status">
            {status}
            {tag && <span className="tag warn">{tag}</span>}
          </span>
          {live ? (
            <span className="num">{countText(point.latest.raw)} <span className="dim">E. coli/100 mL</span></span>
          ) : weekValue ? (
            <span className="num">{weekValue} <span className="dim">E. coli/100 mL</span></span>
          ) : null}
        </div>
        <p className="pc-sub">
          {live ? (
            <>Condição oficial · <AgeClock day={point.latest.day} time={point.latest.time} compact /></>
          ) : (
            <>Condição oficial em {weekDay} · {weekValue ? "com coleta nesta semana" : `sem coleta nesta semana (condição com ${state.age} sem.)`}</>
          )}
        </p>
      </div>

      <p className="muted extra" style={{ fontSize: "0.84rem", margin: "0 0 0.5rem" }}>IMA-SC: “{point.location}”</p>
      {note && <p className="notice extra" style={{ fontSize: "0.82rem", margin: "0 0 0.6rem" }}>{note}</p>}
      <div className="row extra">
        <span>Condição oficial{live ? "" : ` em ${weekDay}`}</span>
        {status}
      </div>
      {live ? (
        <>
          <div className="row extra">
            <span>Última coleta</span>
            <span className="num">{countText(point.latest.raw)} <span className="dim">E. coli/100 mL</span></span>
          </div>
          <p className="extra" style={{ fontSize: "0.84rem", margin: "0.4rem 0 0" }}><AgeClock day={point.latest.day} time={point.latest.time} /></p>
        </>
      ) : (
        <div className="row extra">
          <span>Coleta nesta semana</span>
          <span className="num">{weekValue ? `${weekValue} E. coli/100 mL` : `sem coleta (condição com ${state.age} sem.)`}</span>
        </div>
      )}
      {grids && <div className="extra"><StripCanvas meta={meta} grids={grids} index={index} week={week} /></div>}
      <div className="row extra">
        <span>Acima de {int(LIMIT)}</span>
        <span className="num">{share(point.gt800, point.n)}</span>
      </div>
      <div className="row extra">
        <span>Após condição PRÓPRIA</span>
        <span className="num">{share(point.after_fit.gt800, point.after_fit.n)}</span>
      </div>
      <p className="pc-actions">
        <Link className="btn" href={`/ponto/${point.id}/`}>Abrir o registro completo →</Link>
        <button className="btn more-btn" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Menos" : "Mais"}</button>
      </p>
    </section>
  );
}

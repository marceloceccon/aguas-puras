"use client";

import Link from "next/link";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadGrids, loadTerrain, type Grids, type Terrain } from "@/lib/client-data.ts";
import { dateShort, int, pointTitle } from "@/lib/format.ts";
import { CLASS_COLOR } from "@/lib/strip.ts";
import { STATUS_NAMES, type Meta, type Point } from "@/lib/types.ts";
import { ERA_STARTS, STALE_WEEKS, stateCell, weekOfDay, weekStartDay } from "@/lib/weeks.ts";
import { Map2D, type Bounds, type PointState } from "./Map2D.tsx";
import { PointCard } from "./PointCard.tsx";
import { Mark, StatusBadge } from "./StatusMark.tsx";

// A phone, upright or on its side: too narrow or too short for panels that float over the scene. The same
// condition is written in globals.css, where the layout itself changes; here it only sets a few numbers.
const COMPACT_QUERY = "(max-width: 820px), (max-height: 520px)";

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia(query);
    const update = () => setMatches(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, [query]);
  return matches;
}
import type { SceneHandle } from "@/scene/scene.ts";

type View = "3d" | "2d";

function hasWebGL2(): boolean {
  try {
    return !!document.createElement("canvas").getContext("webgl2");
  } catch {
    return false;
  }
}

function boundsOf(points: Point[], terrain: Bounds | null): Bounds {
  if (terrain) return terrain;
  const lat = points.map((p) => p.lat).filter((v): v is number => v !== null);
  const lon = points.map((p) => p.lon).filter((v): v is number => v !== null);
  const pad = 0.04;
  return { latN: Math.max(...lat) + pad, latS: Math.min(...lat) - pad, lonW: Math.min(...lon) - pad, lonE: Math.max(...lon) + pad };
}

export function Observatory({ meta, points, terrainBounds }: { meta: Meta; points: Point[]; terrainBounds: Bounds | null }) {
  const nWeeks = meta.counts.weeks;
  const latest = nWeeks - 1;
  const [grids, setGrids] = useState<Grids | null>(null);
  const [terrain, setTerrain] = useState<Terrain | null | undefined>(undefined);
  const [view, setView] = useState<View>("2d");
  const [gl, setGl] = useState(false);
  const [week, setWeek] = useState(latest);
  const [selected, setSelected] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [wall, setWall] = useState(true);
  const [tip, setTip] = useState<{ id: string; x: number; y: number } | null>(null);
  const [compass, setCompass] = useState(0);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const [legendOpen, setLegendOpen] = useState(false);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const compact = useMediaQuery(COMPACT_QUERY);

  // The legend sheet closes with Escape, like the menu.
  useEffect(() => {
    if (!legendOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setLegendOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [legendOpen]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<HTMLDivElement>(null);
  const scene = useRef<SceneHandle | null>(null);
  const weekF = useRef(latest);
  const intro = useRef(false);
  const bounds = useMemo(() => boundsOf(points, terrainBounds), [points, terrainBounds]);
  const indexOf = useMemo(() => new Map(points.map((p, i) => [p.id, i])), [points]);

  // What the address asks for: a point, a week, a view.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const ok = hasWebGL2();
    setGl(ok);
    setView(q.get("v") === "2d" || !ok ? "2d" : "3d");
    const p = q.get("p");
    if (p && indexOf.has(p)) setSelected(p);
    const w = Number(q.get("w"));
    if (q.has("w") && Number.isFinite(w)) {
      const clamped = Math.min(latest, Math.max(0, Math.round(w)));
      weekF.current = clamped;
      setWeek(clamped);
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    intro.current = ok && !reduced && q.get("intro") !== "0" && !q.has("w") && q.get("v") !== "2d";
    loadGrids().then(setGrids);
    loadTerrain().then(setTerrain);
  }, [indexOf, latest]);

  // The 3D scene. three.js is loaded only when it is going to be used.
  useEffect(() => {
    if (view !== "3d" || !grids || terrain === undefined || !canvasRef.current) return;
    let disposed = false;
    let handle: SceneHandle | null = null;
    const q = new URLSearchParams(window.location.search);
    import("@/scene/scene.ts")
      .then(({ createScene }) => {
        if (disposed || !canvasRef.current) return;
        handle = createScene(
          canvasRef.current,
          { meta, points, grids, terrain, bounds },
          {
            onPick: (id) => setSelected(id),
            onHover: (id, x, y) => setTip(id ? { id, x, y } : null),
            onCompass: setCompass
          },
          {
            quality: q.get("q") === "low" ? "low" : q.get("q") === "high" ? "high" : "auto",
            reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
            clear: () => window.matchMedia(COMPACT_QUERY).matches
          }
        );
        scene.current = handle;
        handle.setWeek(weekF.current);
        handle.setWall(wall);
        handle.setSelected(selected, false);
        if (intro.current) {
          intro.current = false;
          weekF.current = 0;
          setWeek(0);
          handle.setWeek(0);
          handle.playOpening(16, selected);
          setPlaying(true);
        } else if (selected) {
          handle.setSelected(selected, true);
        }
      })
      .catch((err) => {
        setSceneError(err instanceof Error ? err.message : String(err));
        setView("2d");
      });
    return () => {
      disposed = true;
      handle?.dispose();
      scene.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, grids, terrain, meta, points, bounds]);

  useEffect(() => { scene.current?.setSelected(selected, true); }, [selected]);
  useEffect(() => { scene.current?.setWall(wall); }, [wall]);

  // Playback: time moves, and only then does anything on screen move.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = performance.now();
    const perSecond = nWeeks / 16; // the whole record in about sixteen seconds
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      weekF.current = Math.min(latest, weekF.current + dt * perSecond);
      scene.current?.setWeek(weekF.current);
      setWeek(Math.floor(weekF.current));
      if (weekF.current >= latest) {
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, latest, nWeeks]);

  const scrub = useCallback((w: number) => {
    setPlaying(false);
    weekF.current = w;
    setWeek(w);
    scene.current?.setWeek(w);
  }, []);

  const states: PointState[] = useMemo(() => {
    if (!grids) return points.map((p) => ({ status: p.latest.status, age: 0 }));
    return points.map((_, i) => {
      const s = stateCell(grids.state[i * nWeeks + week]!);
      return { status: s.age > STALE_WEEKS ? "none" : (STATUS_NAMES[s.status] ?? "none"), age: s.age };
    });
  }, [grids, points, nWeeks, week]);

  const summary = useMemo(() => {
    const out = { propria: 0, impropria: 0, other: 0, sampled: [0, 0, 0, 0] as number[], main: 0 };
    points.forEach((p, i) => {
      if (grids) {
        const b = grids.grid[i * nWeeks + week]!;
        if (b !== 0) out.sampled[b & 3]!++;
      }
      if (p.listed === "complementar") return;
      out.main++;
      const s = states[i]!.status;
      if (s === "propria") out.propria++;
      else if (s === "impropria") out.impropria++;
      else out.other++;
    });
    return out;
  }, [points, grids, states, nWeeks, week]);

  const day = weekStartDay(meta.week0, week);
  const live = week >= latest;
  const sel = selected ? points[indexOf.get(selected)!] : null;
  const firstYear = Number(meta.counts.first_day.slice(0, 4));
  const lastYear = Number(meta.counts.last_day.slice(0, 4));
  const tipPoint = tip ? points[indexOf.get(tip.id)!] : null;
  const tipState = tip ? states[indexOf.get(tip.id)!] : null;
  const sampledTotal = summary.sampled[1]! + summary.sampled[2]! + summary.sampled[3]!;

  const legend = (
    <>
      <p>
        Cada marca é uma coleta publicada pelo <a href="https://balneabilidade.ima.sc.gov.br/">IMA-SC</a>, feita pelo Corpo de Bombeiros Militar. A cor e a forma do ponto são a condição oficial.
      </p>
      <div className="legend" aria-label="Legenda">
        <span><svg width="14" height="14" viewBox="-8 -8 16 16"><Mark status="propria" r={5} /></svg> própria</span>
        <span><svg width="14" height="14" viewBox="-8 -8 16 16"><Mark status="impropria" r={4.4} /></svg> imprópria</span>
        <span><svg width="14" height="14" viewBox="-8 -8 16 16"><Mark status="none" r={5} /></svg> sem condição</span>
        <span><svg width="14" height="14" viewBox="-8 -8 16 16"><Mark status="propria" cls="foz" r={5} /></svg> foz, lagoa ou dreno</span>
        <span><svg width="14" height="14" viewBox="-8 -8 16 16"><Mark status="propria" listed="complementar" r={5} /></svg> complementar</span>
      </div>
      <div className="legend" aria-label="Legenda das coletas">
        <span><i className="sw" style={{ background: CLASS_COLOR[1] }} /> coleta até 800</span>
        <span><i className="sw" style={{ background: CLASS_COLOR[2] }} /> acima de 800</span>
        <span><i className="sw" style={{ background: CLASS_COLOR[3] }} /> acima de 2.000</span>
        {view === "3d" && <span>faixas: o registro de cada ponto, com a semana na tela no chão e {firstYear} no topo · relevo exagerado 2,5×</span>}
      </div>
    </>
  );
  const summaryTitle = live ? "Condição oficial agora" : `Condição oficial em ${dateShort(day)}`;
  const summaryNote = "Pontos da lista de locais de banho do IMA-SC. A condição resume as cinco coletas mais recentes de cada ponto. Toque em um ponto para ver o registro dele.";

  return (
    <div className="stage" data-view={view}>
      <div className="hud tl">
        <div className="glass title-block">
          <div className="headrow">
            <span className="eyebrow">Registro público</span>
            <span className="viewtoggle" role="group" aria-label="Visualização">
              <button aria-pressed={view === "3d"} disabled={!gl} onClick={() => setView("3d")} title={gl ? "" : "Este aparelho não oferece WebGL2"}>3D</button>
              <button aria-pressed={view === "2d"} onClick={() => setView("2d")}>Mapa</button>
              <Link href="/tabela/">Tabela</Link>
            </span>
            {/* Shown where the legend does not fit beside the scene. */}
            <button className="btn small legend-btn" aria-expanded={legendOpen} aria-controls="legend-sheet" onClick={() => setLegendOpen(!legendOpen)}>Legenda</button>
          </div>
          <h1>
            {int(meta.counts.samples)} coletas em {int(meta.counts.points)} pontos, desde {firstYear}
          </h1>
          <div className="about">
            {legend}
            {sceneError && <p className="dim">A cena 3D não pôde ser aberta neste aparelho ({sceneError}). O mapa mostra a mesma informação.</p>}
          </div>
        </div>
      </div>

      {/* The scene's own box. On a phone nothing but its corner controls is drawn over it. */}
      <div className="view" ref={viewRef}>
        {view === "3d" ? (
          <canvas ref={canvasRef} className="gl" aria-label="Cena 3D da ilha com os pontos de coleta. A mesma informação está na tabela e no mapa 2D." role="img" />
        ) : (
          <Map2D points={points} bounds={bounds} relief={terrainBounds !== null} states={states} selected={selected} onSelect={setSelected} coveredBottom={compact ? 0 : 84} onHover={(id, x, y) => {
            const rect = viewRef.current?.getBoundingClientRect();
            setTip(id && rect ? { id, x: x - rect.left, y: y - rect.top } : null);
          }} />
        )}

        {tip && tipPoint && tipState && (
          <div className="tip" style={{ left: tip.x, top: tip.y }}>
            <strong>{pointTitle(tipPoint)}</strong> · <StatusBadge status={tipState.status} />
          </div>
        )}

        {view === "3d" && (
          <button className="compass" onClick={() => scene.current?.flyHome()} aria-label="Voltar à vista inicial" title="Voltar à vista inicial">
            <i style={{ transform: `rotate(${compass}deg)` }} />
            N
          </button>
        )}
      </div>

      <div className="hud tr">
        {sel ? (
          <PointCard meta={meta} point={sel} index={indexOf.get(sel.id)!} grids={grids} week={week} state={states[indexOf.get(sel.id)!]!} onClose={() => setSelected(null)} />
        ) : (
          <section className="glass pointcard summary" data-open={summaryOpen ? "1" : "0"}>
            {/* One line that always shows the official counts; the rows open under it. Only where the card is not shown whole. */}
            <button
              className="sumline"
              aria-expanded={summaryOpen}
              aria-label={`${summaryTitle}: ${summary.propria} próprias, ${summary.impropria} impróprias${summary.other > 0 ? `, ${summary.other} sem coleta recente` : ""}, de ${summary.main} pontos. ${summaryOpen ? "Fechar" : "Abrir"} o detalhe.`}
              onClick={() => setSummaryOpen(!summaryOpen)}
            >
              <span className="eyebrow">{summaryTitle}</span>
              <span className="chips" aria-hidden="true">
                <span className="status propria"><svg width="14" height="14" viewBox="-8 -8 16 16"><Mark status="propria" r={5} /></svg>{summary.propria}</span>
                <span className="status impropria"><svg width="14" height="14" viewBox="-8 -8 16 16"><Mark status="impropria" r={4.4} /></svg>{summary.impropria}</span>
                {summary.other > 0 && <span className="status none"><svg width="14" height="14" viewBox="-8 -8 16 16"><Mark status="none" r={5} /></svg>{summary.other}</span>}
                <span className="dim">de {summary.main} pontos</span>
              </span>
              <span className="chev" aria-hidden="true" />
            </button>
            <div className="sumrows">
              <p className="eyebrow" style={{ margin: 0 }}>{summaryTitle}</p>
              <div className="row" style={{ borderTop: 0 }}>
                <StatusBadge status="propria" />
                <span className="num">{summary.propria} de {summary.main} pontos</span>
              </div>
              <div className="row">
                <StatusBadge status="impropria" />
                <span className="num">{summary.impropria} de {summary.main} pontos</span>
              </div>
              {summary.other > 0 && (
                <div className="row">
                  <span className="muted">Sem coleta recente</span>
                  <span className="num">{summary.other} de {summary.main} pontos</span>
                </div>
              )}
              <div className="row">
                <span>Coletas nesta semana</span>
                <span className="num">{sampledTotal}{sampledTotal > 0 && <span className="dim"> · {summary.sampled[2]! + summary.sampled[3]!} acima de 800</span>}</span>
              </div>
              <p className="dim note" style={{ fontSize: "0.78rem", margin: "0.5rem 0 0" }}>{summaryNote}</p>
            </div>
          </section>
        )}
      </div>

      <div className="hud bottom">
        <div className="glass scrub">
          <div className="when">
            <small>{live ? "Semana mais recente" : "Semana de"}</small>
            {dateShort(day)}
          </div>
          <div className="track">
            <div className="eras" aria-hidden="true">
              {ERA_STARTS.map((d) => {
                const w = weekOfDay(meta.week0, d);
                return w > 0 && w < latest ? <i key={d} style={{ left: `${(100 * w) / latest}%` }} title="Mudança de método de laboratório (inferida)" /> : null;
              })}
            </div>
            <input type="range" min={0} max={latest} step={1} value={week} onChange={(e) => scrub(Number(e.target.value))} aria-label="Semana" aria-valuetext={`Semana de ${dateShort(day)}`} style={{ "--fill": `${latest > 0 ? (100 * week) / latest : 100}%` } as CSSProperties} />
            <div className="years" aria-hidden="true">
              <span>{firstYear}</span>
              <span>| método de laboratório mudou</span>
              <span>{lastYear}</span>
            </div>
          </div>
          <div className="actions">
            <button className="btn small play" onClick={() => {
              if (!playing && weekF.current >= latest) { weekF.current = 0; setWeek(0); scene.current?.setWeek(0); }
              setPlaying(!playing);
            }} aria-pressed={playing} aria-label={playing ? "Pausar" : "Rever os anos"}>
              <span aria-hidden="true">{playing ? "❚❚" : "▶"}</span>
              <span className="lbl">{playing ? "Pausar" : "Rever os anos"}</span>
            </button>
            <button className="btn small now" onClick={() => scrub(latest)} disabled={live}>Agora</button>
            {view === "3d" && (
              <button className="btn small mem" onClick={() => setWall(!wall)} aria-pressed={wall} title="Mostrar ou esconder o registro de cada ponto">
                Memória
              </button>
            )}
          </div>
        </div>
      </div>

      {/* How to read the scene, for the screens where the legend is not beside it. It lies over the whole stage. */}
      {legendOpen && (
        <div className="glass legend-sheet" id="legend-sheet" role="region" aria-label="Legenda">
          <div className="pc-head">
            <p className="eyebrow">Como ler</p>
            <button className="btn small close" autoFocus onClick={() => setLegendOpen(false)} aria-label="Fechar a legenda">×</button>
          </div>
          <p>{int(meta.counts.samples)} coletas em {int(meta.counts.points)} pontos, desde {firstYear}.</p>
          {legend}
          <p><i className="eramark" aria-hidden="true" /> Na linha do tempo, as marcas amarelas são as datas em que o método de laboratório mudou (inferido dos dados).</p>
          <p className="dim">{summaryNote}</p>
          {sceneError && <p className="dim">A cena 3D não pôde ser aberta neste aparelho ({sceneError}). O mapa mostra a mesma informação.</p>}
        </div>
      )}
    </div>
  );
}

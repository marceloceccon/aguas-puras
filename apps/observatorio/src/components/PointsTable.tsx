"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { countText, dateShort, daysBetween, int, LIMIT, pct } from "@/lib/format.ts";
import { STALE_WEEKS } from "@/lib/weeks.ts";
import type { Point } from "@/lib/types.ts";
import { StatusBadge } from "./StatusMark.tsx";

type Key = "label" | "beach" | "status" | "last" | "count" | "n" | "rate";

const CLASS_LABEL: Record<string, string> = { praia: "", foz: "foz de rio", lagoa: "lagoa", estrutura: "estrutura" };

/** The orders offered where the table has no header row to tap: on a phone each point is a card. */
const ORDERS: { key: Key; dir: 1 | -1; label: string }[] = [
  { key: "beach", dir: 1, label: "praia, de A a Z" },
  { key: "label", dir: 1, label: "número do ponto" },
  { key: "status", dir: 1, label: "impróprias primeiro" },
  { key: "last", dir: -1, label: "coleta mais recente primeiro" },
  { key: "count", dir: -1, label: "maior resultado primeiro" },
  { key: "rate", dir: -1, label: `mais vezes acima de ${LIMIT} primeiro` },
  { key: "n", dir: -1, label: "mais coletas primeiro" }
];

export function PointsTable({ points, lastDay }: { points: Point[]; lastDay: string }) {
  const [key, setKey] = useState<Key>("beach");
  const [dir, setDir] = useState(1);
  const [query, setQuery] = useState("");

  const rows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("pt-BR");
    const value = (p: Point): string | number => {
      switch (key) {
        case "label": return Number(p.label.replace(/\D/g, "")) || 0;
        case "beach": return p.beach;
        case "status": return p.latest.status;
        case "last": return p.latest.day;
        case "count": return p.latest.value ?? -1;
        case "n": return p.n;
        case "rate": return p.n ? p.gt800 / p.n : -1;
      }
    };
    return points
      .filter((p) => !q || `${p.label} ${p.beach} ${p.location}`.toLocaleLowerCase("pt-BR").includes(q))
      .sort((a, b) => {
        const va = value(a);
        const vb = value(b);
        const c = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "pt-BR");
        return (c || a.id.localeCompare(b.id)) * dir;
      });
  }, [points, key, dir, query]);

  const head = (k: Key, label: string, num = false) => (
    <th className={num ? "num" : undefined} aria-sort={key === k ? (dir > 0 ? "ascending" : "descending") : undefined}>
      <button onClick={() => (key === k ? setDir(-dir) : (setKey(k), setDir(1)))}>
        {label} {key === k ? (dir > 0 ? "↑" : "↓") : ""}
      </button>
    </th>
  );

  return (
    <>
      <p>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filtrar por praia, ponto ou rua" aria-label="Filtrar pontos" style={{ font: "inherit", width: "min(420px, 100%)", padding: "0.45rem 0.7rem", background: "var(--bg-2)", color: "var(--text)", border: "1px solid var(--line-2)", borderRadius: 8 }} />{" "}
        <span className="muted num">{rows.length} de {points.length} pontos</span>
      </p>
      <p className="sortsel">
        <label>
          Ordenar por{" "}
          <select
            value={ORDERS.some((o) => o.key === key && o.dir === dir) ? `${key}:${dir}` : ""}
            onChange={(e) => {
              const o = ORDERS.find((x) => `${x.key}:${x.dir}` === e.target.value);
              if (o) { setKey(o.key); setDir(o.dir); }
            }}
          >
            {!ORDERS.some((o) => o.key === key && o.dir === dir) && <option value="">outra ordem</option>}
            {ORDERS.map((o) => <option key={`${o.key}:${o.dir}`} value={`${o.key}:${o.dir}`}>{o.label}</option>)}
          </select>
        </label>
      </p>
      <div className="scroll-x">
        <table className="data cards points">
          <thead>
            <tr>
              {head("label", "Ponto")}
              {head("beach", "Praia ou lagoa")}
              <th>Local, nas palavras do IMA-SC</th>
              {head("status", "Condição oficial")}
              {head("last", "Última coleta")}
              {head("count", "E. coli / 100 mL", true)}
              {head("n", "Coletas", true)}
              {head("rate", `Acima de ${LIMIT}`, true)}
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id}>
                <td className="c-id"><Link href={`/ponto/${p.id}/`}>{p.label}</Link></td>
                <td className="c-name">
                  {p.listed === "complementar" ? <span className="muted">{p.beach}</span> : p.beach}
                  {p.listed === "complementar" && <div><span className="tag warn">complementar</span></div>}
                </td>
                <td className="muted c-loc">
                  {p.location} {CLASS_LABEL[p.cls] && <span className="tag warn">{CLASS_LABEL[p.cls]}</span>}
                </td>
                <td className="c-status">{daysBetween(p.latest.day, lastDay) > STALE_WEEKS * 7 ? <span className="muted">sem coleta recente</span> : <StatusBadge status={p.latest.status} />}</td>
                {/* The words in "only-cards" stand in for the column headers where each row is drawn as a card. */}
                <td className="num c-last"><span className="only-cards">coleta de </span>{dateShort(p.latest.day)}</td>
                <td className="num c-count">{countText(p.latest.raw)}<span className="only-cards"> E. coli/100 mL</span></td>
                <td className="num c-n">{int(p.n)}<span className="only-cards"> coletas</span></td>
                <td className="num c-rate">{pct(p.gt800, p.n)} <span className="dim">({int(p.gt800)})</span><span className="only-cards"> acima de {LIMIT}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

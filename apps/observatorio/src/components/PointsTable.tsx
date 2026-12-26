"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { countText, dateShort, daysBetween, int, LIMIT, pct } from "@/lib/format.ts";
import { STALE_WEEKS } from "@/lib/weeks.ts";
import type { Point } from "@/lib/types.ts";
import { StatusBadge } from "./StatusMark.tsx";

type Key = "label" | "beach" | "status" | "last" | "count" | "n" | "rate";

const CLASS_LABEL: Record<string, string> = { praia: "", foz: "foz de rio", lagoa: "lagoa", estrutura: "estrutura" };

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
      <div className="scroll-x">
        <table className="data">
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
                <td><Link href={`/ponto/${p.id}/`}>{p.label}</Link></td>
                <td>
                  {p.listed === "complementar" ? <span className="muted">{p.beach}</span> : p.beach}
                  {p.listed === "complementar" && <div><span className="tag warn">complementar</span></div>}
                </td>
                <td className="muted">
                  {p.location} {CLASS_LABEL[p.cls] && <span className="tag warn">{CLASS_LABEL[p.cls]}</span>}
                </td>
                <td>{daysBetween(p.latest.day, lastDay) > STALE_WEEKS * 7 ? <span className="muted">sem coleta recente</span> : <StatusBadge status={p.latest.status} />}</td>
                <td className="num">{dateShort(p.latest.day)}</td>
                <td className="num">{countText(p.latest.raw)}</td>
                <td className="num">{int(p.n)}</td>
                <td className="num">{pct(p.gt800, p.n)} <span className="dim">({int(p.gt800)})</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

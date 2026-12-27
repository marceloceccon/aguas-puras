"use client";

import { useState } from "react";
import { checkInclusion, checkTokenRefersTo, proveRecord, splitLeaves, type Manifest, type ProofRecord, type Step } from "@aguas/proof";
import { withBase } from "@/lib/base.ts";
import { countText, dateShort, int, weekday } from "@/lib/format.ts";
import { CLASS_COLOR } from "@/lib/strip.ts";
import { STATUS_NAMES, type Samples } from "@/lib/types.ts";
import { StatusBadge } from "./StatusMark.tsx";

type ProofState = { manifest: Manifest; leaves: Uint8Array[]; day: string; tokens: { authority: string; bytes: Uint8Array }[] };
let proofCache: Promise<ProofState> | null = null;

async function loadProof(): Promise<ProofState> {
  const log = (await (await fetch(withBase("/data/proof/log.json"))).json()) as { days: { day: string }[] };
  const day = log.days.at(-1)!.day;
  const dir = withBase(`/data/proof/days/${day}`);
  const [manifest, leaves, anchors] = await Promise.all([
    fetch(`${dir}/manifest.json`).then((r) => r.json() as Promise<Manifest>),
    fetch(`${dir}/leaves/sample.bin`).then((r) => r.arrayBuffer()),
    fetch(`${dir}/anchors.json`).then((r) => r.json() as Promise<{ authority: string; file: string; verified: boolean }[]>)
  ]);
  const tokens = await Promise.all(
    anchors.filter((a) => a.verified).map(async (a) => ({ authority: a.authority, bytes: new Uint8Array(await (await fetch(`${dir}/${a.file}`)).arrayBuffer()) }))
  );
  return { manifest, leaves: splitLeaves(new Uint8Array(leaves)), day, tokens };
}

type Row = { day: string; time: string; raw: string; cls: number; status: number; cens: string; rain: string; tide: string; wind: string; src: string };

function rowsOf(s: Samples, from = 0): Row[] {
  const out: Row[] = [];
  for (let i = s.day.length - 1; i >= from; i--) {
    out.push({ day: s.day[i]!, time: s.time[i]!, raw: s.raw[i]!, cls: s.cls[i]!, status: s.status[i]!, cens: s.cens[i]!, rain: s.rain[i]!, tide: s.tide[i]!, wind: s.wind[i]!, src: s.src[i]! });
  }
  return out;
}

const CENS_NOTE: Record<string, string> = {
  left: "abaixo do limite de quantificação",
  right: "acima do limite de quantificação",
  left_inferred: "provável piso do método neste período",
  left_possible: "possível piso do método (sem sinal na origem)"
};

function Verification({ pointId, row }: { pointId: string; row: Row }) {
  const [steps, setSteps] = useState<(Step & { human: string })[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const proof = await (proofCache ??= loadProof());
      const record: ProofRecord = { type: "sample", point: pointId, day: row.day, time: row.time, raw: row.raw, status: STATUS_NAMES[row.status] ?? "indeterminado", tier: "T0", src: row.src };
      const inclusion = proveRecord(record, proof.leaves, proof.manifest);
      const checked = checkInclusion(inclusion, proof.manifest);
      const human: Record<string, string> = {
        manifest: `Manifesto do dia ${dateShort(proof.day)}`,
        tree: `O manifesto compromete ${int(proof.manifest.trees.sample.n)} coletas sob uma única raiz`,
        leaf: "Impressão digital desta linha, calculada agora no seu navegador",
        path: `Caminho de ${inclusion.path.length} passos desta linha até a raiz`
      };
      // The proof library explains each step in English, for the command line. Here a step that passed shows the
      // value a reader can compare; a step that failed keeps the library's own words, which say what went wrong.
      const value: Record<string, string> = {
        manifest: `SHA-256 do manifesto: ${inclusion.manifest}`,
        tree: `raiz: ${inclusion.root}`,
        path: `folha de índice ${int(inclusion.index)} entre ${int(inclusion.n)}`
      };
      const out = checked.map((s) => ({
        ...s,
        human: human[s.name] ?? s.name,
        detail: !s.ok ? s.detail : (value[s.name] ?? s.detail.match(/[0-9a-f]{64}/)?.[0] ?? s.detail)
      }));
      for (const t of proof.tokens) {
        const tok = checkTokenRefersTo(t.bytes, proof.manifest);
        if (tok.ok) tok.detail = "o carimbo cobre a impressão deste manifesto";
        out.push({ ...tok, human: `Carimbo do tempo (${t.authority})${tok.genTime ? `, emitido em ${tok.genTime.replace("T", " ").replace(/(\.\d+)?Z$/, " UTC")}` : ""}` });
      }
      setSteps(out);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (steps) {
    const ok = steps.every((s) => s.ok);
    return (
      <div className="card" style={{ margin: "0.4rem 0", fontSize: "0.82rem" }}>
        <strong style={{ color: ok ? "var(--ok)" : "#ff8a3d" }}>{ok ? "Esta linha está no registro selado." : "A verificação falhou."}</strong>
        <ul style={{ margin: "0.4rem 0 0.3rem", paddingLeft: "1.1rem" }}>
          {steps.map((s, i) => (
            <li key={i}>
              {s.ok ? "✓" : "✗"} {s.human}
              <div className="mono dim" style={{ wordBreak: "break-all" }}>{s.detail}</div>
            </li>
          ))}
        </ul>
        <span className="dim">
          A página lê o carimbo e confere que ele cobre este manifesto. A assinatura da autoridade é conferida pelo comando <span className="mono">aguas-proof verify</span>, com OpenSSL.
        </span>
      </div>
    );
  }
  return (
    <>
      <button className="btn small" onClick={run} disabled={busy}>
        {busy ? "verificando…" : "verificar"}
      </button>
      {error && <div className="dim">não foi possível verificar: {error}</div>}
    </>
  );
}

export function SampleRows({ pointId, initial, total, hasProof }: { pointId: string; initial: Samples; total: number; hasProof: boolean }) {
  const [rows, setRows] = useState<Row[]>(() => rowsOf(initial));
  const [all, setAll] = useState(initial.day.length >= total);
  const [loading, setLoading] = useState(false);

  async function loadAll() {
    setLoading(true);
    try {
      const s = (await (await fetch(withBase(`/data/samples/${pointId}.json`))).json()) as Samples;
      setRows(rowsOf(s));
      setAll(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <div className="scroll-x">
        <table className="data cards samples">
          <thead>
            <tr>
              <th>Data</th>
              <th className="num">E. coli / 100 mL</th>
              <th>Condição publicada</th>
              <th>Chuva · maré · vento</th>
              <th>Linha de origem</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.src}>
                <td className="num c-date" style={{ whiteSpace: "nowrap" }}>
                  {dateShort(r.day)} <span className="dim">{weekday(r.day).slice(0, 3)} {r.time}</span>
                </td>
                <td className="num c-count">
                  <span className="sw" style={{ background: CLASS_COLOR[r.cls], marginRight: 6 }} />
                  {countText(r.raw)}
                  {/* Stands in for the column header where each row is drawn as a card. */}
                  <span className="only-cards dim"> E. coli/100 mL</span>
                  {r.cens && <div className="dim" style={{ fontFamily: "var(--sans)", fontSize: "0.72rem" }}>{CENS_NOTE[r.cens]}</div>}
                </td>
                <td className="c-status"><StatusBadge status={STATUS_NAMES[r.status] ?? "none"} /></td>
                <td className="muted c-env">{[r.rain, r.tide, r.wind].filter(Boolean).join(" · ")}</td>
                <td className="c-src">
                  <span className="only-cards dim">linha de origem </span>
                  <span className="mono dim" style={{ fontSize: "0.76rem" }}>{r.src}</span> {hasProof && <Verification pointId={pointId} row={r} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!all && (
        <p style={{ marginTop: "0.8rem" }}>
          <button className="btn" onClick={loadAll} disabled={loading}>
            {loading ? "carregando…" : `Mostrar todas as ${total} coletas`}
          </button>
        </p>
      )}
    </>
  );
}

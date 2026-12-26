// The share card of one point: its whole record as one image, 1200 × 630.
// This is the first thing most people will see, in a messaging app, before
// they open anything. It must be true without the page around it.

import { classNote, COMPLEMENTAR_NOTE, dateShort, int, LIMIT, pct, pointTitle } from "./format.ts";
import { buildStrip, CLASS_COLOR, EMPTY_COLOR, stripSvg } from "./strip.ts";
import type { Point, Samples } from "./types.ts";

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, max - 1).trimEnd() + "…";
}

export function cardSvg(point: Point, samples: Samples, opts: { synthetic: boolean; firstYear: number; lastYear: number }): string {
  const W = 1200;
  const H = 630;
  const font = "DejaVu Sans, Liberation Sans, Arial, sans-serif";
  const strip = buildStrip(samples, opts.firstYear, opts.lastYear);
  const years = opts.lastYear - opts.firstYear + 1;
  const stripY = 232;
  const rowH = Math.min(13, (H - stripY - 92) / years);
  const own = Number(point.last.slice(0, 4)) - Number(point.first.slice(0, 4)) + 1;
  const note = point.listed === "complementar" ? COMPLEMENTAR_NOTE : classNote(point);
  const legend = [
    [CLASS_COLOR[1], `até ${int(LIMIT)}`],
    [CLASS_COLOR[2], `acima de ${int(LIMIT)}`],
    [CLASS_COLOR[3], "acima de 2.000"],
    [EMPTY_COLOR, "sem coleta"]
  ] as const;
  let lx = 60;
  const legendSvg = legend.map(([color, label]) => {
    const item = `<rect x="${lx}" y="${H - 70}" width="16" height="16" fill="${color}" stroke="#2a3a4e" stroke-width="1"/><text x="${lx + 24}" y="${H - 56}" font-size="19" fill="#b9c8d8">${esc(label)}</text>`;
    lx += 46 + label.length * 11.2;
    return item;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${font}">
<rect width="${W}" height="${H}" fill="#060b14"/>
<rect x="0" y="0" width="${W}" height="6" fill="#56b4e9"/>
<text x="60" y="76" font-size="26" fill="#7fb9dc" letter-spacing="2">${own === 1 ? "1 ANO" : `${own} ANOS`} DO SEU PONTO</text>
<text x="${W - 60}" y="76" font-size="20" fill="#5f7286" text-anchor="end">Observatório AguasPuras</text>
<text x="60" y="132" font-size="46" font-weight="bold" fill="#f2f6fa">${esc(clip(pointTitle(point), 44))}</text>
<text x="60" y="172" font-size="24" fill="#b9c8d8">${esc(clip(`${int(point.n)} coletas desde ${point.first.slice(0, 4)} · ${int(point.gt800)} acima de ${int(LIMIT)} E. coli/100 mL (${pct(point.gt800, point.n)}) · última em ${dateShort(point.latest.day)}`, 96))}</text>
<text x="60" y="208" font-size="20" fill="#e6c229">${esc(clip(note, 110))}</text>
${stripSvg(strip, 60, stripY, W - 120, rowH, { labels: true, fontSize: 15 })}
${legendSvg}
<text x="60" y="${H - 22}" font-size="18" fill="#8fa3b8">Cada célula é uma coleta publicada. Fonte: IMA-SC · coletas do Corpo de Bombeiros Militar de Santa Catarina</text>
${opts.synthetic ? `<g transform="translate(${W - 330} 96)"><rect width="270" height="44" rx="6" fill="#f0e442"/><text x="135" y="30" font-size="22" font-weight="bold" fill="#111" text-anchor="middle">DADOS SINTÉTICOS</text></g>` : ""}
</svg>`;
}

// Wording and number formats, Brazilian Portuguese. Pure functions: the
// build, the page and the share-card script all use them.

import type { LocationClass, Point, StatusName } from "./types.ts";

export const LIMIT = 800;
export const LIMIT_LATEST = 2000;

const WEEKDAYS = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

export function int(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** A share of k in n, always with its count. Whole percent, "menos de 1%" when small but not zero. */
export function share(k: number, n: number): string {
  if (n <= 0) return "sem coletas";
  const pct = (100 * k) / n;
  const text = k === 0 ? "0%" : pct < 1 ? "menos de 1%" : `${Math.round(pct)}%`;
  return `${text} (${int(k)} de ${int(n)})`;
}

export function pct(k: number, n: number): string {
  if (n <= 0) return "–";
  const p = (100 * k) / n;
  return k === 0 ? "0%" : p < 1 ? "<1%" : `${Math.round(p)}%`;
}

function parts(day: string): [number, number, number] {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return [y, m, d];
}

export function dayUtc(day: string): number {
  const [y, m, d] = parts(day);
  return Date.UTC(y, m - 1, d);
}

export function dateShort(day: string): string {
  const [y, m, d] = parts(day);
  return `${String(d).padStart(2, "0")}/${String(m).padStart(2, "0")}/${y}`;
}

export function dateLong(day: string): string {
  const [y, m, d] = parts(day);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

export function weekday(day: string): string {
  return WEEKDAYS[new Date(dayUtc(day)).getUTCDay()]!;
}

/** Today's date in Florianópolis, whatever the reader's time zone. */
export function todayInFloripa(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function daysBetween(fromDay: string, toDay: string): number {
  return Math.round((dayUtc(toDay) - dayUtc(fromDay)) / 86_400_000);
}

export function ageText(days: number): string {
  if (days <= 0) return "hoje";
  if (days === 1) return "há 1 dia";
  return `há ${int(days)} dias`;
}

export const STATUS_LABEL: Record<StatusName, string> = { propria: "PRÓPRIA", impropria: "IMPRÓPRIA", indeterminado: "INDETERMINADA" };

/** The count as the agency published it, with thousands separators and its sign. */
export function countText(raw: string): string {
  const m = /^\s*([<>]=?)?\s*(\d+)\s*$/.exec(raw);
  if (!m) return raw || "–";
  return `${m[1] ?? ""}${int(Number(m[2]))}`;
}

const CLASS_NOTE: Record<LocationClass, string> = {
  praia: "",
  foz: "Ponto de coleta na foz de um rio: não representa a praia inteira.",
  lagoa: "Ponto de coleta em lagoa ou na sua saída, não em praia de mar.",
  estrutura: "Ponto de coleta junto a uma estrutura de drenagem ou saneamento: não representa a praia inteira."
};

export function classNote(p: Pick<Point, "cls">): string {
  return CLASS_NOTE[p.cls] ?? "";
}

const CLASS_TAG: Record<LocationClass, string> = { praia: "", foz: "foz de rio", lagoa: "lagoa", estrutura: "drenagem" };

/** The same caveat in a word or two, for a card too small for the sentence. Empty for a sea-beach point. */
export function classTag(p: Pick<Point, "cls" | "listed">): string {
  return p.listed === "complementar" ? "complementar" : (CLASS_TAG[p.cls] ?? "");
}

export const COMPLEMENTAR_NOTE = "Ponto complementar: monitorado pelo IMA-SC, fora da lista de locais de banho.";

/** A point's name. Complementary points do not carry a beach name in their title. */
export function pointTitle(p: Pick<Point, "label" | "beach" | "listed">): string {
  return p.listed === "complementar" ? `${p.label} · ponto complementar` : `${p.label} · ${p.beach}`;
}

export function pointSentence(p: Point): string {
  const since = p.first.slice(0, 4);
  return `${int(p.n)} coletas desde ${since}; ${int(p.gt800)} acima de ${int(LIMIT)} E. coli/100 mL (${pct(p.gt800, p.n)}). Última coleta: ${dateShort(p.latest.day)}.`;
}

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { stateCount } from "../src/lib/audit.ts";
import { cardSvg } from "../src/lib/card.ts";
import { ageText, classNote, classTag, countText, daysBetween, pct, pointTitle, share, weekday } from "../src/lib/format.ts";
import { buildStrip, STRIP_COLS } from "../src/lib/strip.ts";
import type { Point, Samples } from "../src/lib/types.ts";
import { gridCell, stateCell, weekOfDay, weekStartDay } from "../src/lib/weeks.ts";

const point = (over: Partial<Point> = {}): Point => ({
  id: "03-praia-do-exemplo", beach: "Praia do Exemplo", label: "Ponto 03", location: "Em frente à Rua Um", cls: "praia", listed: "main", code: null,
  lat: -27.5, lon: -48.5, n: 4, first: "2020-01-06", last: "2021-01-04", years: 2, gt800: 1, gt2000: 0, rate800: 0.25,
  after_fit: { n: 3, gt800: 1 }, rain: { wet_n: 1, wet_gt800: 1, dry_n: 3, dry_gt800: 0 }, weeks_multi: 0,
  latest: { day: "2021-01-04", time: "08:40", raw: "<10", value: 10, cls: 1, status: "propria", rain: "Ausente", src: "f.csv#L2" }, ...over
});

const samples: Samples = {
  day: ["2020-01-02", "2020-01-06", "2020-12-28", "2021-01-04"], time: ["08:00", "08:10", "08:20", "08:40"], raw: ["900", "20", "2500", "<10"],
  value: [900, 20, 2500, 10], cls: [2, 1, 3, 1], status: [1, 1, 2, 1], cens: ["", "", "", "left"], era: [3, 3, 3, 3],
  rain: ["Intensa", "Ausente", "Ausente", "Ausente"], tide: ["", "", "", ""], wind: ["", "", "", ""], src: ["a#1", "a#2", "a#3", "b#1"]
};

describe("wording", () => {
  it("never shows a rate without its count", () => {
    expect(share(187, 629)).toBe("30% (187 de 629)");
    expect(share(3, 629)).toBe("menos de 1% (3 de 629)");
    expect(share(0, 40)).toBe("0% (0 de 40)");
    expect(share(0, 0)).toBe("sem coletas");
    expect(pct(3, 629)).toBe("<1%");
  });
  it("keeps the agency's sign on a censored count", () => {
    expect(countText("<10")).toBe("<10");
    expect(countText(">24196")).toBe(">24.196");
    expect(countText("1467")).toBe("1.467");
  });
  it("gives a complementary point no beach name in its title", () => {
    expect(pointTitle(point())).toBe("Ponto 03 · Praia do Exemplo");
    expect(pointTitle(point({ listed: "complementar" }))).toBe("Ponto 03 · ponto complementar");
  });
  it("qualifies a point that is not a beach site", () => {
    expect(classNote(point())).toBe("");
    expect(classNote(point({ cls: "foz" }))).toMatch(/não representa a praia inteira/);
  });
  it("keeps the qualifier on the short card a phone shows", () => {
    // The phone's card has no room for the sentence, but a point that is not a sea beach must still say so.
    for (const cls of ["praia", "foz", "lagoa", "estrutura"] as const) {
      expect(classTag({ cls, listed: "main" }) !== "").toBe(classNote({ cls }) !== "");
    }
    expect(classTag({ cls: "praia", listed: "complementar" })).toBe("complementar");
    expect(classTag({ cls: "foz", listed: "complementar" })).toBe("complementar");
  });

  it("counts days and names weekdays without a time zone slipping in", () => {
    expect(weekday("2026-12-21")).toBe("segunda-feira");
    expect(weekday("2026-12-26")).toBe("sábado");
    expect(daysBetween("2026-12-21", "2026-12-26")).toBe(5);
    expect(ageText(5)).toBe("há 5 dias");
    expect(ageText(0)).toBe("hoje");
  });
});

describe("weeks and grid bytes", () => {
  it("round-trips a day through its week", () => {
    expect(weekStartDay("2002-12-30", 0)).toBe("2002-12-30");
    expect(weekOfDay("2002-12-30", "2003-01-05")).toBe(0);
    expect(weekOfDay("2002-12-30", "2003-01-06")).toBe(1);
    expect(weekStartDay("2002-12-30", weekOfDay("2002-12-30", "2026-12-21"))).toBe("2026-12-21");
  });
  it("unpacks the bundle's bytes", () => {
    expect(gridCell(3 | (2 << 2) | 16 | (3 << 5) | 128)).toEqual({ cls: 3, status: 2, censored: true, era: 3, several: true });
    expect(stateCell(1 | (9 << 2))).toEqual({ status: 1, age: 9 });
  });
});

describe("the strip", () => {
  it("puts each sample in its year and week, and keeps the latest of a shared week", () => {
    const strip = buildStrip(samples);
    expect(strip.firstYear).toBe(2020);
    expect(strip.lastYear).toBe(2021);
    expect(strip.cells.length).toBe(3);
    const first = strip.cells.find((c) => c.year === 2020 && c.col === 0)!;
    expect(first.cls).toBe(1); // 6 January replaces 2 January in the same week of the year
    expect(strip.cells.every((c) => c.col >= 0 && c.col < STRIP_COLS)).toBe(true);
  });
  it("makes a card that states the record and the qualifier", () => {
    const svg = cardSvg(point({ cls: "foz" }), samples, { synthetic: true, firstYear: 2020, lastYear: 2021 });
    expect(svg).toContain("2 ANOS DO SEU PONTO");
    expect(svg).toContain("1 acima de 800 E. coli/100 mL (25%)");
    expect(svg).toContain("não representa a praia inteira");
    expect(svg).toContain("DADOS SINTÉTICOS");
    expect(svg).not.toMatch(/segur|própria para banho/i);
  });
});

describe("counts of reviewed sentences", () => {
  it("agree in number with what they count", () => {
    expect(stateCount("published", 1)).toBe("1 revisada, sem ressalva");
    expect(stateCount("published", 11)).toBe("11 revisadas, sem ressalva");
    expect(stateCount("downgraded", 17)).toBe("17 pistas com ressalva");
    expect(stateCount("needs_human", 1)).toBe("1 aguarda leitura de uma pessoa");
    expect(stateCount("needs_human", 5)).toBe("5 aguardam leitura de uma pessoa");
  });
});

describe("the phone layout", () => {
  it("is switched by the same condition in the stylesheet and in the page", () => {
    // The stylesheet moves the panels around the scene; the page tells the scene and the flat map that nothing
    // covers them. If the two conditions drift apart, one of them frames the picture for the wrong layout.
    const page = readFileSync(new URL("../src/components/Observatory.tsx", import.meta.url), "utf8");
    const css = readFileSync(new URL("../src/app/globals.css", import.meta.url), "utf8");
    const query = /COMPACT_QUERY = "([^"]+)"/.exec(page)?.[1];
    expect(query).toBeTruthy();
    expect(css).toContain(`@media ${query} {`);
  });
});

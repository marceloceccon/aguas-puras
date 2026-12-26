// Shapes of the data bundle written by the pipeline (pipeline/aguas/bundle.py).

export type Listed = "main" | "complementar" | "";
export type LocationClass = "praia" | "foz" | "lagoa" | "estrutura";
export type StatusName = "propria" | "impropria" | "indeterminado";

export type Latest = { day: string; time: string; raw: string; value: number | null; cls: number; status: StatusName; rain: string; src: string };

export type Point = {
  id: string;
  beach: string;
  label: string;
  location: string;
  cls: LocationClass;
  listed: Listed;
  code: string | null;
  lat: number | null;
  lon: number | null;
  n: number;
  first: string;
  last: string;
  years: number;
  gt800: number;
  gt2000: number;
  rate800: number | null;
  after_fit: { n: number; gt800: number };
  rain: { wet_n: number; wet_gt800: number; dry_n: number; dry_gt800: number };
  weeks_multi: number;
  latest: Latest;
};

export type Meta = {
  schema: number;
  synthetic: boolean;
  generated_at: string;
  municipality: string;
  source: { name: string; url: string; files: { name: string; sha256: string; bytes: number; samples: number }[] };
  counts: {
    samples: number; points: number; beaches: number; first_day: string; last_day: string; weeks: number; weekend: number;
    gt800: number; gt2000: number; with_count: number; status: Record<string, number>; points_main: number; points_complementar: number;
  };
  week0: string;
  order: string[];
  [key: string]: unknown;
};

/** Columns of public/data/samples/<id>.json. */
export type Samples = {
  day: string[]; time: string[]; raw: string[]; value: (number | null)[]; cls: number[]; status: number[];
  cens: string[]; era: number[]; rain: string[]; tide: string[]; wind: string[]; src: string[];
};

export const STATUS_NAMES: Record<number, StatusName> = { 1: "propria", 2: "impropria", 3: "indeterminado" };

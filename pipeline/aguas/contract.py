"""The data contract: how one row of the state agency's export becomes one sample.

Everything downstream (bundle, audit, models, proof records) reads samples
through this module, so every rule about the data lives in one place.

Standard library only. The exports are untrusted text: they are parsed, never
executed, and a row that does not fit the contract is counted and reported,
not silently dropped.
"""
from __future__ import annotations

import csv
import glob
import hashlib
import json
import os
import re
import unicodedata
from dataclasses import dataclass, field, asdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

TZ = ZoneInfo("America/Sao_Paulo")

# Weeks are counted from this Monday. Week 0 holds the first sample on record.
WEEK0 = date(2002, 12, 30)

# CONAMA 274/2000 limits for E. coli per 100 mL.
LIMIT_SAMPLE = 800       # art. 2 par. 1 (c): "no máximo 800"
LIMIT_LATEST = 2000      # art. 2 par. 4 (b): the latest sample alone makes the water unfit

# Laboratory eras. The bounds are inferred from the values themselves (how many
# distinct counts a year holds, where the floor and ceiling sit) and are to be
# confirmed with the agency. They matter because a method change looks like an
# event when the record is replayed.
#   era 1: about 35 distinct values a year, floor flagged "<20", ceiling ">=16000"
#   era 2: a floor at 230 with no flag
#   era 3: 350-400 distinct values a year, ceiling ">24196"
ERA2_START = date(2011, 10, 1)
ERA3_START = date(2013, 11, 1)
ERA2_FLOOR = 230
# From this date the export flags non-detects as "<10". Before it, a plain 10
# may be a non-detect or a real count; the contract marks it as possible.
LT10_FLAG_START = date(2026, 7, 27)

STATUS = {"PRÓPRIA": "propria", "IMPRÓPRIA": "impropria", "INDETERMINADO": "indeterminado"}

_NUM = re.compile(r"^\s*(>=|<=|>|<)?\s*([0-9]+(?:[.,][0-9]+)?)\s*$")
_WS = re.compile(r"\s+")


def norm_text(s: str) -> str:
    """Collapse runs of whitespace. The export spells some names with a doubled space."""
    return _WS.sub(" ", s).strip()


def slugify(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode("ascii").lower()
    return re.sub(r"[^a-z0-9]+", "-", s).strip("-")


def point_slug(beach: str, label: str) -> str:
    """Stable, readable identifier within one municipality, e.g. "98-praia-dos-ingleses"."""
    m = re.search(r"(\d+)", label)
    num = f"{int(m.group(1)):02d}" if m else slugify(label)
    return f"{num}-{slugify(beach)}"


def era_of(d: date) -> int:
    if d < ERA2_START:
        return 1
    if d < ERA3_START:
        return 2
    return 3


def week_of(d: date) -> int:
    return (d - WEEK0).days // 7


def _plain(text: str) -> str:
    return unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii").lower()


def is_lagoon_name(place: str) -> bool:
    """True when the place a point is filed under is itself a lagoon ("Lagoa ...")."""
    return re.match(r"lagoa\b", _plain(place).strip()) is not None


def location_class(text: str, place: str = "") -> str:
    """Classify a point from the agency's own words for it.

    "foz": at a river mouth or on a stream. "lagoa": inside or at the outlet of a
    lagoon, either because the location text says so or because the place the
    agency files the point under is itself a lagoon ("Lagoa ..."). "estrutura":
    next to a utility or drainage structure. "praia": none of these. The class
    says where the bottle is filled. It says nothing about the cause of a result.

    The place name matters: a point filed under a lagoon carries a street
    address as its location, with no word about water in it, and would
    otherwise be read as a sea beach. A beach whose name merely contains the
    word ("Praia da Barra da Lagoa") is not a lagoon.
    """
    t = _plain(text)
    if re.search(r"\bfoz\b|\briozinho\b|\bno rio\b|\bdo rio\b|\bcorrego\b|\bcanal\b", t):
        return "foz"
    if re.search(r"\bna lagoa\b|\bda lagoa\b", t) or is_lagoon_name(place):
        return "lagoa"
    if re.search(r"\bcasan\b|\bbolsao\b|\bemissario\b|\bgaleria\b|\bdrenagem\b|\bestacao\b", t):
        return "estrutura"
    return "praia"


@dataclass(frozen=True, slots=True)
class Sample:
    point: str            # point slug
    beach: str
    label: str            # "Ponto 98"
    location: str         # the agency's location text
    day: str              # YYYY-MM-DD, local
    time: str             # HH:MM local, "" when the export has none
    utc: str              # ISO 8601 in UTC, "" when there is no time of day
    week: int
    era: int
    raw: str              # the count exactly as exported, e.g. ">24196"
    qualifier: str        # "", "<", "<=", ">", ">="
    value: int | None     # count per 100 mL, None when unparseable
    cens: str             # "", "left", "right", "left_inferred", "left_possible"
    gt800: bool | None    # exceeds the per-sample limit as the legal text reads it
    ge800: bool | None    # the reading the agency's practice seems to have used before 2020
    gt2000: bool | None
    cls: int              # 0 no count, 1 up to 800, 2 above 800 up to 2000, 3 above 2000
    status: str           # "propria", "impropria", "indeterminado"
    rain: str
    tide: str
    wind: str
    water_c: str
    air_c: str
    tier: str             # "T0": official laboratory
    src: str              # file name and 1-based line number in the export


@dataclass
class Point:
    id: str
    beach: str
    label: str
    location: str
    location_class: str
    code: str = ""        # the agency's own identifier
    lat: float | None = None
    lon: float | None = None
    listed: str = ""      # "main": in the agency's list of bathing points;
                          # "complementar": in its list of complementary points;
                          # "": in neither list today
    agency_status: str = ""   # the status on the agency's map when it was fetched
    agency_last: str = ""     # the agency's own "last collection" date


@dataclass
class Report:
    """What the loader saw, so a run can say exactly what it kept and what it did not."""
    files: list[dict] = field(default_factory=list)
    rows_read: int = 0
    rows_no_records: int = 0     # "Sem registros": the export's marker for a point with no sample that year
    rows_bad_shape: int = 0
    rows_bad_date: int = 0
    rows_duplicate: int = 0
    rows_no_count: int = 0
    names_respelled: int = 0


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _parse_count(raw: str, d: date) -> tuple[str, int | None, str]:
    m = _NUM.match(raw)
    if not m:
        return "", None, ""
    qual = m.group(1) or ""
    val = int(round(float(m.group(2).replace(",", "."))))
    if qual in ("<", "<="):
        cens = "left"
    elif qual in (">", ">="):
        cens = "right"
    elif era_of(d) == 2 and val == ERA2_FLOOR:
        cens = "left_inferred"
    elif era_of(d) == 3 and val == 10 and d < LT10_FLAG_START:
        cens = "left_possible"
    else:
        cens = ""
    return qual, val, cens


def _exceeds(val: int | None, cens: str, limit: int, inclusive: bool = False) -> bool | None:
    if val is None:
        return None
    if cens == "right":
        # ">24196" certainly exceeds 800. A ceiling below the limit would not, but
        # no ceiling in the record is that low.
        return val >= limit
    if cens.startswith("left"):
        # "<20" is certainly under 800. A floor above the limit would be unknown.
        return False if val <= limit else None
    return val >= limit if inclusive else val > limit


def load_samples(raw_dir: str) -> tuple[list[Sample], Report]:
    """Read every yearly export in raw_dir and return the samples in a fixed order."""
    rep = Report()
    out: list[Sample] = []
    seen: set[tuple[str, str, str]] = set()
    for path in sorted(glob.glob(os.path.join(raw_dir, "historico_*.csv"))):
        name = os.path.basename(path)
        n_file = 0
        with open(path, encoding="utf-8-sig", newline="") as fh:
            rd = csv.reader(fh)
            header = next(rd, None)
            if header is None:
                continue
            col = {h: i for i, h in enumerate(header)}
            need = ["Balneario", "Ponto Coleta", "Localização", "Data", "Hora", "Vento", "Maré", "Chuva",
                    "E. coli NMP*/100ml", "Condição"]
            missing = [c for c in need if c not in col]
            if missing:
                raise ValueError(f"{name}: the export no longer has the columns {missing}")
            water = next((h for h in header if h.startswith("Água")), None)
            air = next((h for h in header if h.startswith("Ar ")), None)
            for lineno, r in enumerate(rd, start=2):
                rep.rows_read += 1
                if len(r) != len(header):
                    if r and r[-1].strip() == "Sem registros":
                        rep.rows_no_records += 1
                    else:
                        rep.rows_bad_shape += 1
                    continue
                g = lambda c: r[col[c]].strip()
                try:
                    d = datetime.strptime(g("Data"), "%d/%m/%Y").date()
                except ValueError:
                    rep.rows_bad_date += 1
                    continue
                hhmm = g("Hora")
                try:
                    t = datetime.strptime(hhmm, "%H:%M").time() if hhmm else None
                except ValueError:
                    t = None
                beach_raw, label = g("Balneario"), norm_text(g("Ponto Coleta"))
                beach = norm_text(beach_raw)
                if beach != beach_raw:
                    rep.names_respelled += 1
                pid = point_slug(beach, label)
                key = (pid, d.isoformat(), hhmm)
                if key in seen:
                    rep.rows_duplicate += 1
                    continue
                seen.add(key)
                raw = g("E. coli NMP*/100ml")
                qual, val, cens = _parse_count(raw, d)
                if val is None:
                    rep.rows_no_count += 1
                gt800 = _exceeds(val, cens, LIMIT_SAMPLE)
                gt2000 = _exceeds(val, cens, LIMIT_LATEST)
                cls = 0 if val is None else (3 if gt2000 else 2 if gt800 else 1)
                utc = ""
                if t is not None:
                    local = datetime.combine(d, t, tzinfo=TZ)
                    utc = local.astimezone(ZoneInfo("UTC")).strftime("%Y-%m-%dT%H:%MZ")
                out.append(Sample(
                    point=pid, beach=beach, label=label, location=norm_text(g("Localização")),
                    day=d.isoformat(), time=hhmm if t is not None else "", utc=utc,
                    week=week_of(d), era=era_of(d), raw=raw, qualifier=qual, value=val, cens=cens,
                    gt800=gt800, ge800=_exceeds(val, cens, LIMIT_SAMPLE, inclusive=True), gt2000=gt2000,
                    cls=cls, status=STATUS.get(g("Condição").upper(), "indeterminado"),
                    rain=g("Chuva"), tide=g("Maré"), wind=g("Vento"),
                    water_c=r[col[water]].strip() if water else "", air_c=r[col[air]].strip() if air else "",
                    tier="T0", src=f"{name}#L{lineno}",
                ))
                n_file += 1
        rep.files.append({"name": name, "sha256": sha256_file(path), "bytes": os.path.getsize(path), "samples": n_file})
    out.sort(key=lambda s: (s.point, s.day, s.time))
    return out, rep


def load_points(samples: list[Sample], raw_dir: str) -> list[Point]:
    """One Point per sampling point seen in the samples, joined to the agency's two lists.

    mapa.json is the agency's map of bathing points; mapa_complementar.json is its
    list of "complementary" points, which it monitors but does not treat as
    bathing sites. Both are optional: without them points have no coordinates.
    """
    latest: dict[str, Sample] = {}
    for s in samples:
        latest[s.point] = s          # samples are sorted, so the last one wins
    pts = {pid: Point(id=pid, beach=s.beach, label=s.label, location=s.location,
                      location_class=location_class(s.location, s.beach)) for pid, s in latest.items()}
    for fname, kind in (("mapa.json", "main"), ("mapa_complementar.json", "complementar")):
        path = os.path.join(raw_dir, fname)
        if not os.path.exists(path):
            continue
        with open(path, encoding="utf-8") as fh:
            for row in json.load(fh):
                pid = point_slug(norm_text(row.get("BALNEARIO", "")), norm_text(row.get("PONTO_NOME", "")))
                p = pts.get(pid)
                if p is None or p.listed:
                    continue
                # Two municipalities can share a beach name and label. The location
                # text is the tie-breaker; it must match the export's.
                if norm_text(row.get("LOCALIZACAO", "")) != p.location:
                    continue
                p.listed = kind
                p.code = row.get("CODIGO", "")
                try:
                    p.lat, p.lon = float(row["LATITUDE"]), float(row["LONGITUDE"])
                except (KeyError, TypeError, ValueError):
                    p.lat = p.lon = None
                p.agency_status = row.get("CONDICAO", "")
                p.agency_last = row.get("ULTIMA_COLETA", "")
    return sorted(pts.values(), key=lambda p: p.id)


def week_start(week: int) -> date:
    return WEEK0 + timedelta(days=7 * week)


def as_dict(obj) -> dict:
    return asdict(obj)

"""Build the static bundle the observatory loads.

The bundle is a view of the samples, shaped for a browser: one small JSON per
point, two binary grids (point by week) that the 3D scene reads as textures,
and the totals shown on screen. Every figure here is computed from the samples
returned by the contract; nothing is typed in by hand.
"""
from __future__ import annotations

import json
import os
import struct
from collections import defaultdict
from datetime import date, datetime, timezone

from . import contract as c

SCHEMA = 1
STATUS_CODE = {"propria": 1, "impropria": 2, "indeterminado": 3}


def _rate(k: int, n: int) -> float | None:
    return round(k / n, 4) if n else None


def build(samples: list[c.Sample], points: list[c.Point], report: c.Report, out_dir: str, *,
          municipality: str, synthetic: bool, source_url: str, generated_at: str | None = None) -> dict:
    os.makedirs(os.path.join(out_dir, "samples"), exist_ok=True)
    by_point: dict[str, list[c.Sample]] = defaultdict(list)
    for s in samples:
        by_point[s.point].append(s)

    n_weeks = max(s.week for s in samples) + 1
    order = [p.id for p in points]
    grid = bytearray(len(order) * n_weeks)       # what was measured that week
    state = bytearray(len(order) * n_weeks)      # the status in force that week, and its age
    value = bytearray(len(order) * n_weeks * 2)  # the count behind each grid cell

    point_rows = []
    for pi, p in enumerate(points):
        rows = by_point[p.id]
        base = pi * n_weeks
        per_week: dict[int, list[c.Sample]] = defaultdict(list)
        for s in rows:
            per_week[s.week].append(s)
        for w, ws in per_week.items():
            s = ws[-1]                            # several samples in a week: the latest one is shown
            b = s.cls | (STATUS_CODE.get(s.status, 0) << 2) | ((1 if s.cens else 0) << 4) | (s.era << 5)
            if len(ws) > 1:
                b |= 0x80
            grid[base + w] = b
            struct.pack_into("<H", value, (base + w) * 2, min(s.value or 0, 65535))
        # Carry the status forward week by week, with the age of the sample behind it.
        cur, age = 0, 0
        for w in range(n_weeks):
            if w in per_week:
                cur, age = STATUS_CODE.get(per_week[w][-1].status, 0), 0
            elif cur:
                age += 1
            state[base + w] = cur | (min(age, 63) << 2)

        valid = [s for s in rows if s.gt800 is not None]
        after_fit = [(a, b) for a, b in zip(rows, rows[1:]) if a.status == "propria" and b.gt800 is not None]
        rain_heavy = [s for s in valid if s.rain in ("Moderada", "Intensa")]
        rain_none = [s for s in valid if s.rain == "Ausente"]
        last = rows[-1]
        point_rows.append({
            "id": p.id, "beach": p.beach, "label": p.label, "location": p.location,
            "cls": p.location_class, "listed": p.listed, "code": p.code, "lat": p.lat, "lon": p.lon,
            "n": len(rows), "first": rows[0].day, "last": last.day,
            "years": len({s.day[:4] for s in rows}),
            "gt800": sum(1 for s in valid if s.gt800), "gt2000": sum(1 for s in valid if s.gt2000),
            "rate800": _rate(sum(1 for s in valid if s.gt800), len(valid)),
            "after_fit": {"n": len(after_fit), "gt800": sum(1 for _, b in after_fit if b.gt800)},
            "rain": {"wet_n": len(rain_heavy), "wet_gt800": sum(1 for s in rain_heavy if s.gt800),
                     "dry_n": len(rain_none), "dry_gt800": sum(1 for s in rain_none if s.gt800)},
            "weeks_multi": sum(1 for ws in per_week.values() if len(ws) > 1),
            "latest": {"day": last.day, "time": last.time, "raw": last.raw, "value": last.value,
                       "cls": last.cls, "status": last.status, "rain": last.rain, "src": last.src},
        })
        cols = {
            "day": [s.day for s in rows], "time": [s.time for s in rows], "raw": [s.raw for s in rows],
            "value": [s.value for s in rows], "cls": [s.cls for s in rows],
            "status": [STATUS_CODE.get(s.status, 0) for s in rows], "cens": [s.cens for s in rows],
            "era": [s.era for s in rows], "rain": [s.rain for s in rows], "tide": [s.tide for s in rows],
            "wind": [s.wind for s in rows], "src": [s.src for s in rows],
        }
        with open(os.path.join(out_dir, "samples", f"{p.id}.json"), "w", encoding="utf-8") as fh:
            json.dump(cols, fh, ensure_ascii=False, separators=(",", ":"))

    # City totals per week and per year, so that a rate is never shown without its sample count.
    wk = [[0, 0, 0, 0] for _ in range(n_weeks)]
    yr: dict[str, list[int]] = defaultdict(lambda: [0, 0, 0, 0])
    for s in samples:
        wk[s.week][s.cls] += 1
        yr[s.day[:4]][s.cls] += 1

    valid = [s for s in samples if s.gt800 is not None]
    meta = {
        "schema": SCHEMA,
        "synthetic": synthetic,
        "generated_at": generated_at or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "municipality": municipality,
        "source": {"name": "IMA-SC, Programa de Balneabilidade" if not synthetic else "dados sintéticos de teste",
                   "url": source_url, "files": report.files},
        "counts": {
            "samples": len(samples), "points": len(points), "beaches": len({p.beach for p in points}),
            "first_day": min(s.day for s in samples), "last_day": max(s.day for s in samples),
            "weeks": n_weeks, "weekend": sum(1 for s in samples if date.fromisoformat(s.day).weekday() >= 5),
            "gt800": sum(1 for s in valid if s.gt800), "gt2000": sum(1 for s in valid if s.gt2000),
            "with_count": len(valid),
            "status": {k: sum(1 for s in samples if s.status == k) for k in ("propria", "impropria", "indeterminado")},
            "points_main": sum(1 for p in points if p.listed == "main"),
            "points_complementar": sum(1 for p in points if p.listed == "complementar"),
        },
        "week0": c.WEEK0.isoformat(),
        "limits": {"sample": c.LIMIT_SAMPLE, "latest": c.LIMIT_LATEST},
        "eras": [
            {"era": 1, "from": None, "to": (c.ERA2_START).isoformat()},
            {"era": 2, "from": c.ERA2_START.isoformat(), "to": c.ERA3_START.isoformat()},
            {"era": 3, "from": c.ERA3_START.isoformat(), "to": None},
        ],
        "loader": {k: getattr(report, k) for k in ("rows_read", "rows_no_records", "rows_bad_shape", "rows_bad_date",
                                                    "rows_duplicate", "rows_no_count", "names_respelled")},
        "order": order,
        "grid": {"file": "grid.bin", "bits": "0-1 class, 2-3 status, 4 censored, 5-6 era, 7 several samples"},
        "state": {"file": "state.bin", "bits": "0-1 status in force, 2-7 age in weeks (capped at 63)"},
        "value": {"file": "value.bin", "type": "uint16 little-endian, count per 100 mL"},
    }
    with open(os.path.join(out_dir, "grid.bin"), "wb") as fh:
        fh.write(grid)
    with open(os.path.join(out_dir, "state.bin"), "wb") as fh:
        fh.write(state)
    with open(os.path.join(out_dir, "value.bin"), "wb") as fh:
        fh.write(value)
    with open(os.path.join(out_dir, "points.json"), "w", encoding="utf-8") as fh:
        json.dump(point_rows, fh, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(out_dir, "city.json"), "w", encoding="utf-8") as fh:
        json.dump({"weeks": wk, "years": dict(sorted(yr.items()))}, fh, separators=(",", ":"))
    with open(os.path.join(out_dir, "meta.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=1)
    return meta

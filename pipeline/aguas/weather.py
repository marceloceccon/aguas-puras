"""Daily rain from a gridded reanalysis, for the rain experiment.

The sampler writes "Ausente", "Fraca", "Moderada" or "Intensa" next to each
sample. That note does not exist before the sample is taken, so a forecast
cannot use it. This module fetches the one rain input that covers the whole
record without gaps: daily precipitation from the Open-Meteo archive API
(data CC BY 4.0, free for non-commercial use, no key).

Two products are kept apart because they are different things:

  "era5"   one model for every year (about 25 km cells). Used for the experiment,
           because training and test years must see the same kind of rain.
  "best"   the provider's best match per date (finer cells, but the model behind
           it changes over the years). Kept as a second opinion.

Requests carry rounded coordinates and dates, nothing else. Every response is
written under the raw directory and a range that is on disk is never asked for
again. The responses are untrusted data: they are parsed as JSON and read as
numbers, never executed.

Standard library only.
"""
from __future__ import annotations

import glob
import json
import math
import os
import time
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone

from . import contract as c

API = "https://archive-api.open-meteo.com/v1/archive"
UA = "Mozilla/5.0 (compatible; python-urllib)"
START = date(2003, 1, 1)
PAUSE_S = 10.0     # a 24-year request weighs many calls against the provider's per-minute limit
# product -> (value of the API's `models` parameter, rounding step in degrees)
PRODUCTS = {"era5": ("era5", 0.25), "best": ("", 0.1)}


def snap(x: float, step: float) -> float:
    """Round to the grid step, half away from the floor, so the result does not depend on float parity."""
    return round(math.floor(x / step + 0.5) * step, 4)


def cells_for(points: list[c.Point], step: float) -> list[tuple[float, float]]:
    return sorted({(snap(p.lat, step), snap(p.lon, step)) for p in points if p.lat is not None and p.lon is not None})


def _fname(product: str, lat: float, lon: float, start: date, end: date) -> str:
    return f"{product}_{lat:+.2f}_{lon:+.2f}_{start.isoformat()}_{end.isoformat()}.json"


def _parse_name(path: str):
    stem = os.path.basename(path)[:-5]
    parts = stem.split("_")
    if len(parts) != 5:
        return None
    try:
        return parts[0], float(parts[1]), float(parts[2]), date.fromisoformat(parts[3]), date.fromisoformat(parts[4])
    except ValueError:
        return None


def _read_days(path: str) -> dict[str, float | None]:
    with open(path, encoding="utf-8") as fh:
        doc = json.load(fh)
    daily = doc.get("daily") or {}
    days, vals = daily.get("time") or [], daily.get("precipitation_sum") or []
    out: dict[str, float | None] = {}
    for d, v in zip(days, vals):
        if isinstance(d, str) and len(d) == 10:
            out[d] = float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None
    return out


def load(weather_dir: str) -> dict[str, dict[tuple[float, float], dict[str, float | None]]]:
    """All cached rain: product -> cell -> day -> millimetres (None where the source has no value yet).

    Files are merged per cell. Where two files cover the same day, a value wins
    over a gap, and the file fetched for the later range wins over the earlier.
    """
    out: dict[str, dict[tuple[float, float], dict[str, float | None]]] = {}
    files = []
    for path in glob.glob(os.path.join(weather_dir, "*.json")):
        meta = _parse_name(path)
        if meta:
            files.append((meta[4], meta[3], path, meta))
    for _end, _start, path, (product, lat, lon, _s, _e) in sorted(files):
        cell = out.setdefault(product, {}).setdefault((lat, lon), {})
        for d, v in _read_days(path).items():
            if v is not None or d not in cell:
                cell[d] = v
    return out


def _missing_from(cell: dict[str, float | None], start: date, end: date) -> date | None:
    """First day in [start, end] with no value on disk, or None when the range is complete."""
    d = start
    while d <= end:
        if cell.get(d.isoformat()) is None:
            return d
        d += timedelta(days=1)
    return None


def fetch(weather_dir: str, points: list[c.Point], *, end: date | None = None, products=("era5", "best"),
          log=print) -> list[str]:
    """Download what is missing, one request per grid cell and product. Returns the files written.

    A range already on disk is not requested again. When a cell has values up to
    some day, only the days after it are asked for. No retries: an unexpected
    answer stops the run.
    """
    os.makedirs(weather_dir, exist_ok=True)
    end = end or (datetime.now(timezone.utc).date() - timedelta(days=1))
    have = load(weather_dir)
    written = []
    first = True
    for product in products:
        model, step = PRODUCTS[product]
        for lat, lon in cells_for(points, step):
            cell = have.get(product, {}).get((lat, lon), {})
            frm = _missing_from(cell, START, end)
            if frm is None:
                continue
            name = _fname(product, lat, lon, frm, end)
            path = os.path.join(weather_dir, name)
            if os.path.exists(path):
                continue                      # this exact range was already asked for; do not ask again
            q = {"latitude": f"{lat:.2f}", "longitude": f"{lon:.2f}", "start_date": frm.isoformat(),
                 "end_date": end.isoformat(), "daily": "precipitation_sum", "timezone": "America/Sao_Paulo"}
            if model:
                q["models"] = model
            if not first:
                time.sleep(PAUSE_S)
            first = False
            req = urllib.request.Request(API + "?" + urllib.parse.urlencode(q), headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as resp:
                if resp.status != 200:
                    raise RuntimeError(f"weather source answered {resp.status} for {name}")
                body = resp.read()
            doc = json.loads(body)
            if not isinstance(doc, dict) or "daily" not in doc:
                raise RuntimeError(f"weather source sent an unexpected document for {name}")
            with open(path, "wb") as fh:
                fh.write(body)
            with open(os.path.join(weather_dir, "requests.log"), "a", encoding="utf-8") as fh:
                fh.write(f"{datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')} GET {product} "
                         f"{lat:.2f},{lon:.2f} {frm}..{end} {len(body)} bytes\n")
            written.append(name)
            log("fetched", name)
    return written


class Rain:
    """Daily rain for one product, looked up by point."""

    def __init__(self, product: str, cells: dict[tuple[float, float], dict[str, float | None]],
                 points: list[c.Point]):
        self.product = product
        self.cells = cells
        keys = sorted(cells)
        self._of: dict[str, tuple[float, float] | None] = {}
        for p in points:
            if p.lat is None or p.lon is None or not keys:
                self._of[p.id] = None
                continue
            k = math.cos(math.radians(p.lat))
            self._of[p.id] = min(keys, key=lambda ll: ((ll[0] - p.lat) ** 2 + ((ll[1] - p.lon) * k) ** 2, ll))
        days = sorted({d for cell in cells.values() for d, v in cell.items() if v is not None})
        self.first, self.last = (days[0], days[-1]) if days else ("", "")
        self._mean: dict[str, float | None] = {}

    def cell_of(self, point_id: str):
        return self._of.get(point_id)

    def mm(self, point_id: str, day: date) -> float | None:
        """Rain in millimetres on a local calendar day, or None when the source has no value."""
        key = day.isoformat()
        cell = self._of.get(point_id)
        if cell is not None:
            return self.cells[cell].get(key)
        if key not in self._mean:               # a point with no coordinates gets the mean of all cells
            vals = [v for v in (cl.get(key) for cl in self.cells.values()) if v is not None]
            self._mean[key] = sum(vals) / len(vals) if vals else None
        return self._mean[key]

    def features(self, point_id: str, day: date) -> dict:
        """Rain sums before a sampling day D, and the total of D itself.

        r24, r48, r72 and r7d are sums over the 1, 2, 3 and 7 days that end with
        D-1: all of it has fallen before D begins. `dry` counts the days before D
        with under 1 mm, up to 14. `same` is the total of day D, which includes
        rain that falls after the bottle is filled. `missing` is True when any of
        the seven days before D has no value; those days count as zero.
        """
        prev = [self.mm(point_id, day - timedelta(days=i)) for i in range(1, 15)]
        missing = any(v is None for v in prev[:7])
        z = [0.0 if v is None else v for v in prev]
        dry = 0
        for v in z:
            if v >= 1.0:
                break
            dry += 1
        same = self.mm(point_id, day)
        return {"r24": z[0], "r48": z[0] + z[1], "r72": sum(z[:3]), "r7d": sum(z[:7]), "dry": dry,
                "same": 0.0 if same is None else same, "missing": missing, "same_missing": same is None}

    def describe(self) -> dict:
        return {"product": self.product, "cells": len(self.cells), "first": self.first, "last": self.last}


def rain_for(weather_dir: str | None, points: list[c.Point]) -> dict[str, Rain]:
    if not weather_dir or not os.path.isdir(weather_dir):
        return {}
    return {product: Rain(product, cells, points) for product, cells in sorted(load(weather_dir).items()) if cells}

"""Fetch the state agency's public bathing-water export, politely.

One POST per year returns that year's samples for a municipality as CSV. The
raw bytes are kept exactly as received; their SHA-256 goes into the day's proof
manifest so that anyone can compare this copy with their own download.

Rules: at least 1.5 s between requests, a plain User-Agent, no retries, stop at
the first response that is not what was asked for. Years already on disk are
not fetched again unless they are the current year or --all is given, because
only the current year changes in normal operation.
"""
from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timezone

BASE = "https://balneabilidade.ima.sc.gov.br/"
USER_AGENT = "Mozilla/5.0 (compatible; water-quality-observatory; public data reuse)"
DELAY_S = 1.5
FIRST_YEAR = 2003

_last = [0.0]


def _slug(name: str) -> str:
    return "".join(ch if ch.isascii() and ch.isalnum() else "_" for ch in name.lower())


def _request(path: str, data: dict | None, log_path: str) -> tuple[int, str, bytes]:
    wait = DELAY_S - (time.time() - _last[0])
    if wait > 0:
        time.sleep(wait)
    body = urllib.parse.urlencode(data or {}).encode("utf-8")
    req = urllib.request.Request(BASE + path, data=body, method="POST", headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=180) as r:
            status, ctype, raw = r.status, r.headers.get("Content-Type", ""), r.read()
    except urllib.error.HTTPError as e:
        status, ctype, raw = e.code, e.headers.get("Content-Type", ""), e.read()
    finally:
        _last[0] = time.time()
    with open(log_path, "a", encoding="utf-8") as fh:
        stamp = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        fh.write(f"{stamp} POST {BASE}{path} {json.dumps(data or {}, ensure_ascii=False)} -> {status} {ctype} {len(raw)}\n")
    return status, ctype, raw


def fetch(raw_dir: str, municipality: str = "Florianópolis", *, all_years: bool = False,
          today: date | None = None) -> list[str]:
    """Download what is missing into raw_dir. Returns the files written."""
    os.makedirs(raw_dir, exist_ok=True)
    log_path = os.path.join(raw_dir, "requests.log")
    today = today or date.today()
    written: list[str] = []

    for fname, data in (("mapa.json", {}), ("mapa_complementar.json", {"complementar": "1"})):
        status, ctype, raw = _request("relatorio/mapa", data, log_path)
        if status != 200:
            raise RuntimeError(f"relatorio/mapa returned {status}; stopping")
        json.loads(raw)                      # must be JSON, or the source changed
        with open(os.path.join(raw_dir, fname), "wb") as fh:
            fh.write(raw)
        written.append(fname)

    for year in range(FIRST_YEAR, today.year + 1):
        fname = f"historico_{_slug(municipality)}_{year}.csv"
        path = os.path.join(raw_dir, fname)
        if os.path.exists(path) and year != today.year and not all_years:
            continue
        status, ctype, raw = _request("relatorio/exportarCSV",
                                      {"municipioID": municipality, "localID": "0", "ano": str(year)}, log_path)
        if status != 200 or "csv" not in ctype.lower() or not raw.lstrip(b"\xef\xbb\xbf").startswith(b"Municipio"):
            raise RuntimeError(f"export for {year} returned {status} {ctype}; stopping without retry")
        with open(path, "wb") as fh:
            fh.write(raw)
        written.append(fname)
    return written

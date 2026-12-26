"""Records for the proof log.

A record is a small JSON object that will become one leaf of a day's Merkle
tree. Two rules keep hashes identical across languages: a record holds only
strings, integers, booleans and null (no floats), and the proof package, not
this module, decides the byte form that gets hashed.
"""
from __future__ import annotations

import json
import os

from . import contract as c


def snapshot_records(report: c.Report, *, source: str, fetched_at: str) -> list[dict]:
    return [{"type": "snapshot", "source": source, "file": f["name"], "sha256": f["sha256"],
             "bytes": f["bytes"], "rows": f["samples"], "fetched_at": fetched_at} for f in report.files]


def sample_records(samples: list[c.Sample]) -> list[dict]:
    return [{"type": "sample", "point": s.point, "day": s.day, "time": s.time, "raw": s.raw,
             "status": s.status, "tier": s.tier, "src": s.src} for s in samples]


def write_jsonl(path: str, records: list[dict]) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        for r in records:
            for k, v in r.items():
                if isinstance(v, float):
                    raise TypeError(f"record field {k!r} is a float; use an integer or a string")
            fh.write(json.dumps(r, ensure_ascii=False, sort_keys=True, separators=(",", ":")) + "\n")

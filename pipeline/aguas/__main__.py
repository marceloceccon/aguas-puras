"""Command line for the pipeline.

    python3 -m aguas fetch   [--raw DIR] [--all]
    python3 -m aguas build   [--raw DIR] [--out DIR] [--synthetic]
    python3 -m aguas weather [--raw DIR] [--weather DIR]
    python3 -m aguas audit   [--raw DIR] [--out DIR] [--synthetic] [--weather DIR] [--issued YYYY-MM-DDTHH:MMZ]
                             [--boot N] [--seal] [--refreeze] [--previous FILE]

`build` reads the raw exports, applies the data contract and writes the bundle
and the proof records. With --synthetic it reads the made-up fixture instead,
which is what CI and anyone without the agency's data use.

`weather` downloads daily rain from a public reanalysis for the grid cells the
points fall in. `audit` writes the audit report, the scoreboard, the typed
findings and the day's forecast records. It needs numpy; `fetch` and `build`
do not.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
from datetime import datetime, timezone

from . import bundle, contract, ingest, records

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
FIXTURE = os.path.join(os.path.dirname(HERE), "fixtures", "synthetic")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="aguas")
    sub = ap.add_subparsers(dest="cmd", required=True)
    f = sub.add_parser("fetch", help="download the public exports that are missing")
    f.add_argument("--raw", default=os.path.join(REPO, "data", "raw", "ima"))
    f.add_argument("--all", action="store_true", help="fetch every year again, not only the current one")
    b = sub.add_parser("build", help="build the bundle and the proof records")
    b.add_argument("--raw", default=None)
    b.add_argument("--out", default=None)
    b.add_argument("--synthetic", action="store_true")
    w = sub.add_parser("weather", help="download daily reanalysis rain for the points' grid cells")
    w.add_argument("--raw", default=os.path.join(REPO, "data", "raw", "ima"))
    w.add_argument("--weather", default=os.path.join(REPO, "data", "raw", "weather"))
    u = sub.add_parser("audit", help="audit report, scoreboard, findings and forecast records")
    u.add_argument("--raw", default=None)
    u.add_argument("--out", default=None)
    u.add_argument("--synthetic", action="store_true")
    u.add_argument("--weather", default=None, help="folder with cached rain; default depends on --synthetic")
    u.add_argument("--issued", default=None, help="issue time in UTC, YYYY-MM-DDTHH:MMZ; default is now")
    u.add_argument("--boot", type=int, default=1000, help="resamples for the intervals")
    u.add_argument("--seal", action="store_true", help="keep the forecast batch in the append-only store")
    u.add_argument("--refreeze", action="store_true", help="recompute the experiment's frozen values")
    u.add_argument("--previous", default=None, help="an earlier records/sample.jsonl to compare the source against")
    a = ap.parse_args(argv)

    if a.cmd == "fetch":
        for name in ingest.fetch(a.raw, all_years=a.all):
            print("fetched", name)
        return 0

    if a.cmd == "weather":
        from . import weather
        if not os.path.isdir(a.raw):
            print(f"no raw data in {a.raw}. Run `python3 -m aguas fetch` first.", file=sys.stderr)
            return 2
        samples, _ = contract.load_samples(a.raw)
        names = weather.fetch(a.weather, contract.load_points(samples, a.raw))
        print(f"{len(names)} file(s) written to {a.weather}")
        return 0

    if a.cmd == "audit":
        from . import report
        raw = a.raw or (FIXTURE if a.synthetic else os.path.join(REPO, "data", "raw", "ima"))
        out = a.out or os.path.join(REPO, "data", "synthetic" if a.synthetic else "real")
        wdir = a.weather or (os.path.join(FIXTURE, "weather") if a.synthetic else os.path.join(REPO, "data", "raw", "weather"))
        if not os.path.isdir(raw):
            print(f"no raw data in {raw}. Run `python3 -m aguas fetch` first, or pass --synthetic.", file=sys.stderr)
            return 2
        issued = a.issued or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ")
        summary = report.run(raw, out, synthetic=a.synthetic, weather_dir=wdir, issued=issued, B=a.boot,
                             seal=a.seal, refreeze=a.refreeze, previous=a.previous)
        print(json.dumps(summary, ensure_ascii=False, indent=1))
        return 0

    raw = a.raw or (FIXTURE if a.synthetic else os.path.join(REPO, "data", "raw", "ima"))
    out = a.out or os.path.join(REPO, "data", "synthetic" if a.synthetic else "real")
    if not os.path.isdir(raw):
        print(f"no raw data in {raw}. Run `python3 -m aguas fetch` first, or pass --synthetic.", file=sys.stderr)
        return 2
    samples, report = contract.load_samples(raw)
    if not samples:
        print(f"no samples found in {raw}", file=sys.stderr)
        return 2
    points = contract.load_points(samples, raw)
    now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    meta = bundle.build(samples, points, report, os.path.join(out, "bundle"),
                        municipality="Município Fictício" if a.synthetic else "Florianópolis",
                        synthetic=a.synthetic, source_url=ingest.BASE, generated_at=now)
    rec_dir = os.path.join(out, "records")
    records.write_jsonl(os.path.join(rec_dir, "snapshot.jsonl"),
                        records.snapshot_records(report, source="ima-sc/balneabilidade", fetched_at=now))
    records.write_jsonl(os.path.join(rec_dir, "sample.jsonl"), records.sample_records(samples))
    print(json.dumps({"out": out, **meta["counts"], "loader": meta["loader"]}, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

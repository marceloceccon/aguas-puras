"""Shared setup for the audit tests: the synthetic fixture, one full run of it, and small checks.

Everything here runs on invented data with no network. The full run is made
once per test process and written to a temporary folder that is removed at exit.
"""
import atexit
import csv
import functools
import json
import os
import shutil
import sys
import tempfile
from datetime import date

HERE = os.path.dirname(os.path.abspath(__file__))
PIPELINE = os.path.dirname(HERE)
sys.path.insert(0, PIPELINE)

FIXTURE = os.path.join(PIPELINE, "fixtures", "synthetic")
WEATHER = os.path.join(FIXTURE, "weather")
DATA = os.path.join(os.path.dirname(PIPELINE), "data")
ISSUED = "2026-12-26T03:00Z"
BOOT = 60            # resamples in the tests: enough to exercise the code, not to trust an interval


def tmpdir() -> str:
    path = tempfile.mkdtemp(prefix="aguas-test-")
    atexit.register(shutil.rmtree, path, True)
    return path


@functools.cache
def fixture():
    from aguas import contract as c
    samples, _ = c.load_samples(FIXTURE)
    return samples, c.load_points(samples, FIXTURE)


@functools.cache
def backtest():
    from aguas import models as m, weather
    samples, points = fixture()
    frame = m.build_frame(samples, rains=weather.rain_for(WEATHER, points))
    bt = m.fit_backtest(frame)
    return frame, bt, m.evaluate(bt, B=BOOT)


def read_json(path, *, floats_ok=False):
    def no_float(text):
        raise AssertionError(f"a float ({text}) in {path}")
    with open(path, encoding="utf-8") as fh:
        return json.load(fh) if floats_ok else json.load(fh, parse_float=no_float)


def read_text(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def read_jsonl(path):
    with open(path, encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def load_outputs(out: str) -> dict:
    audit = os.path.join(out, "audit")
    return {"out": out,
            "report": read_json(os.path.join(audit, "report.json")),
            "scoreboard": read_json(os.path.join(audit, "scoreboard.json")),
            "findings": read_json(os.path.join(audit, "findings.json")),
            "frozen": read_json(os.path.join(audit, "experiment_frozen.json")),
            "model": read_json(os.path.join(audit, "model.json")),
            "forecasts": read_jsonl(os.path.join(out, "records", "forecast.jsonl")),
            "markdown": read_text(os.path.join(audit, "report.md"))}


def run_audit(raw: str = FIXTURE, out: str | None = None, **kw) -> dict:
    from aguas import report
    out = out or tmpdir()
    args = {"synthetic": True, "weather_dir": WEATHER, "issued": ISSUED, "B": BOOT}
    args.update(kw)
    summary = report.run(raw, out, **args)
    return {"summary": summary, **load_outputs(out)}


@functools.cache
def full_run() -> dict:
    return run_audit()


def truncated_fixture(last_day: str) -> str:
    """A copy of the fixture as the source would have looked on `last_day`: later rows are not there yet."""
    out = tmpdir()
    cut = date.fromisoformat(last_day)
    for name in sorted(os.listdir(FIXTURE)):
        src = os.path.join(FIXTURE, name)
        if os.path.isdir(src):
            continue
        if not name.endswith(".csv"):
            shutil.copy(src, os.path.join(out, name))
            continue
        with open(src, encoding="utf-8-sig", newline="") as fh:
            lines = fh.read().splitlines(keepends=True)
        if int(name.rsplit("_", 1)[1][:4]) > cut.year:
            continue
        keep = [lines[0]]
        for line in lines[1:]:
            cells = next(csv.reader([line]))           # a location text may hold commas
            try:
                d, mth, y = cells[4].split("/")
                if date(int(y), int(mth), int(d)) > cut:
                    continue
            except (IndexError, ValueError):
                pass                                   # a "no records" row has no date: keep it
            keep.append(line)
        with open(os.path.join(out, name), "w", encoding="utf-8-sig", newline="") as fh:
            fh.writelines(keep)
    return out


def walk(obj, path=""):
    """Every (path, value) in a JSON document, containers included."""
    yield path, obj
    if isinstance(obj, dict):
        for k, v in obj.items():
            yield from walk(v, f"{path}.{k}")
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            yield from walk(v, f"{path}[{i}]")


def is_rate(obj) -> bool:
    return isinstance(obj, dict) and set(obj) == {"k", "n"}
